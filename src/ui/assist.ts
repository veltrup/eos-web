// Editing assistance: autocompletion, code templates and the pretty printer.
import autocompletion from '../data/lang/autocompletion_de.txt?raw';
import templatesText from '../data/lang/templates_de.txt?raw';
import { ALIGNMENT_CONSTANTS, COLOR_CONSTANTS, FILLSTYLE_CONSTANTS, LINESTYLE_CONSTANTS, tokenize, type Token } from '../lang/lexer';
import { type EType, systemFunctionList, systemType } from '../runtime/library';
import { type Completion, type CompletionProvider, INDENT } from './editor';

// ---------------------------------------------------------------- data

const membersByClass = new Map<string, Completion[]>();
const classCompletions: Completion[] = [];

for (const raw of autocompletion.split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq < 0) continue;
  const key = line.slice(0, eq).trim();
  const value = line.slice(eq + 1).trim();
  const cls = key.split('.')[0];
  const marker = value[0];
  if (marker === '$') continue;
  const [template, doc = ''] = value.slice(1).split('#');
  const [signature, ...rest] = doc.split('<br>');
  const kind: Completion['kind'] = marker === '@' ? 'method' : marker === '%' ? 'attribute' : 'class';
  const item: Completion = { label: template, insert: template, kind, detail: kind === 'class' ? undefined : signature.replace(template, '').trim() || undefined, doc: rest.length ? `<b>${signature}</b><br>${rest.join('<br>')}` : doc };
  if (cls === 'class') classCompletions.push(item);
  else {
    const list = membersByClass.get(cls) ?? [];
    list.push(item);
    membersByClass.set(cls, list);
  }
}

export interface Template {
  label: string;
  text: string;
}

export const TEMPLATES: Template[] = templatesText
  .split('\n')
  .map((l) => /^\s*\w+\s*=\s*([^#]+)#(.*)$/.exec(l))
  .filter((m): m is RegExpExecArray => !!m)
  .map((m) => ({ label: m[1].trim(), text: m[2].replace(/\\n/g, '\n').trim() }));

const KEYWORD_COMPLETIONS: Completion[] = [
  'wiederhole', 'mal', 'immer', 'solange', 'bis', 'tue', 'wenn', 'dann', 'sonst', 'für', 'methode', 'anweisung',
  'programm', 'klasse', 'erweitert', 'ergebnis', 'selbst', 'und', 'oder', 'nicht', 'wahr', 'falsch', 'haltepunkt',
  'beenden', 'einfügen',
].map((k) => ({ label: k, insert: k, kind: 'keyword' }));

const CONSTANT_COMPLETIONS: Completion[] = [
  ...[...COLOR_CONSTANTS].map((c) => ({ label: c, insert: c, kind: 'constant' as const, detail: 'Farbe' })),
  ...[...LINESTYLE_CONSTANTS].map((c) => ({ label: c, insert: c, kind: 'constant' as const, detail: 'Linienart' })),
  ...[...FILLSTYLE_CONSTANTS].map((c) => ({ label: c, insert: c, kind: 'constant' as const, detail: 'Füllart' })),
  ...[...ALIGNMENT_CONSTANTS].map((c) => ({ label: c, insert: c, kind: 'constant' as const, detail: 'Ausrichtung' })),
];

const FUNCTION_COMPLETIONS: Completion[] = systemFunctionList().map((f) => {
  const tpl = TEMPLATES.find((t) => t.text.toLowerCase().startsWith(`${f.name}(`));
  const insert = tpl?.text ?? `${f.name}(${f.params.map((_, i) => `x${i + 1}`).join(',')})`;
  return { label: insert, insert, kind: 'function', detail: tpl?.label ?? `: ${f.ret}` };
});

// ------------------------------------------------------- source scanning

interface UserClassInfo {
  name: string;
  superName: string | null;
  props: Map<string, string>;
  methods: string[];
}

interface Scan {
  vars: Map<string, string>;
  classes: Map<string, UserClassInfo>;
  subs: string[];
}

/** Collects declarations from (possibly broken) source text using tokens only. */
function scan(text: string): Scan {
  const tokens = tokenize(text).filter((t) => t.kind !== 'eof');
  const vars = new Map<string, string>();
  const classes = new Map<string, UserClassInfo>();
  const subs: string[] = [];
  let cls: UserClassInfo | null = null;
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'kw' && t.value === 'klasse' && tokens[i + 1]?.kind === 'ident') {
      const name = tokens[i + 1];
      const sup = tokens[i + 2]?.value === 'erweitert' ? tokens[i + 3]?.text ?? null : null;
      cls = { name: name.text, superName: sup, props: new Map(), methods: [] };
      classes.set(name.value, cls);
      depth = 0;
      continue;
    }
    if (t.kind === 'end' && t.value === 'klasse') cls = null;
    if (t.kind === 'kw' && (t.value === 'methode' || t.value === 'anweisung') && tokens[i + 1]?.kind === 'ident') {
      const name = tokens[i + 1];
      const params: string[] = [];
      for (let k = i + 2; k < tokens.length && tokens[k].text !== ')' && tokens[k].line === name.line; k++) {
        if (tokens[k].kind === 'ident' && tokens[k + 1]?.text !== ':' && tokens[k - 1]?.text === ':') continue;
        if (tokens[k].kind === 'ident' && (tokens[k + 1]?.text === ':' || tokens[k + 1]?.text === ',')) params.push(tokens[k].text);
      }
      const sig = `${name.text}(${params.join(',')})`;
      if (cls && depth === 0) cls.methods.push(sig);
      else subs.push(sig);
      depth++;
      continue;
    }
    if (t.kind === 'end' && (t.value === 'methode' || t.value === 'anweisung')) depth = Math.max(0, depth - 1);
    // declaration: a, b : TYPE
    if (t.kind === 'ident' && (i === 0 || tokens[i - 1].text !== '.')) {
      const names: Token[] = [t];
      let k = i + 1;
      while (tokens[k]?.text === ',' && tokens[k + 1]?.kind === 'ident') {
        names.push(tokens[k + 1]);
        k += 2;
      }
      if (tokens[k]?.text === ':' && tokens[k + 1]?.kind === 'ident' && tokens[k + 1].line === t.line) {
        const typeName = tokens[k + 1].text;
        for (const n of names) {
          if (cls && depth === 0) cls.props.set(n.value, typeName);
          else vars.set(n.value, typeName);
        }
        i = k + 1;
      }
    }
  }
  return { vars, classes, subs };
}

function systemMembers(type: EType | null): Completion[] {
  const result: Completion[] = [];
  const seen = new Set<string>();
  for (let t: EType | null = type; t; t = t.sup) {
    for (const c of membersByClass.get(t.id) ?? []) {
      const key = c.label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(c);
      }
    }
  }
  return result;
}

function membersOf(typeName: string, s: Scan, depth = 0): Completion[] {
  const st = systemType(typeName);
  if (st) return systemMembers(st);
  const uc = s.classes.get(typeName.toLowerCase());
  if (!uc || depth > 10) return [];
  const own: Completion[] = [
    ...[...uc.props].map(([n, t]) => ({ label: n, insert: n, kind: 'attribute' as const, detail: `: ${t}` })),
    ...uc.methods.map((m) => ({ label: m, insert: m, kind: 'method' as const, detail: uc.name })),
  ];
  return uc.superName ? [...own, ...membersOf(uc.superName, s, depth + 1)] : own;
}

function rank(items: Completion[], prefix: string): Completion[] {
  const p = prefix.toLowerCase();
  if (!p) return items;
  const starts = items.filter((c) => c.label.toLowerCase().startsWith(p));
  const contains = items.filter((c) => !c.label.toLowerCase().startsWith(p) && c.label.toLowerCase().includes(p));
  return [...starts, ...contains];
}

export const completionProvider: CompletionProvider = (text, caret) => {
  const before = text.slice(0, caret);
  const word = /[\p{L}\p{N}_]*$/u.exec(before)![0];
  const from = caret - word.length;
  // inside a comment or string: no completion
  const last = tokenize(before, true).filter((t) => t.kind !== 'eof').pop();
  if (last && (last.kind === 'comment' || (last.kind === 'string' && last.end >= caret && word === ''))) return null;
  const s = scan(text);
  const member = /([\p{L}\p{N}_]+)\s*\.\s*[\p{L}\p{N}_]*$/u.exec(before);
  if (member) {
    const target = member[1].toLowerCase();
    let typeName = s.vars.get(target) ?? null;
    if (!typeName && target === 'fenster') typeName = 'fenster';
    if (!typeName) return null;
    return { from, items: rank(membersOf(typeName, s), word) };
  }
  const items: Completion[] = [
    ...[...s.vars].map(([n, t]) => ({ label: n, insert: n, kind: 'variable' as const, detail: `: ${t}` })),
    ...s.subs.map((m) => ({ label: m, insert: m, kind: 'method' as const, detail: 'eigene Methode' })),
    ...classCompletions,
    ...[...s.classes.values()].map((c) => ({ label: c.name, insert: c.name, kind: 'class' as const, detail: 'eigene Klasse' })),
    ...FUNCTION_COMPLETIONS,
    ...KEYWORD_COMPLETIONS,
    ...CONSTANT_COMPLETIONS,
  ];
  return { from, items: rank(items, word) };
};

// --------------------------------------------------------- pretty print

const OPENERS = new Set(['wiederhole', 'wenn', 'für', 'programm', 'methode', 'anweisung', 'klasse', 'einfügen']);

/** Re-indents the program with three spaces per block level. */
export function formatSource(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, INDENT).split('\n');
  const tokens = tokenize(text.replace(/\r\n?/g, '\n'), true).filter((t) => t.kind !== 'eof');
  const byLine = new Map<number, Token[]>();
  for (const t of tokens) {
    if (t.kind === 'comment') continue;
    const list = byLine.get(t.line) ?? [];
    list.push(t);
    byLine.set(t.line, list);
  }
  // lines inside multi-line comments keep their indentation
  const verbatim = new Set<number>();
  for (const t of tokens) {
    if (t.kind !== 'comment') continue;
    const endLine = t.line + (t.text.match(/\n/g)?.length ?? 0);
    for (let l = t.line + 1; l <= endLine; l++) verbatim.add(l);
  }
  let level = 0;
  const out: string[] = [];
  lines.forEach((line, i) => {
    const n = i + 1;
    if (verbatim.has(n)) {
      out.push(line.replace(/\s+$/, ''));
      return;
    }
    const content = line.trim();
    if (!content) {
      out.push('');
      return;
    }
    const toks = byLine.get(n) ?? [];
    let opens = 0;
    let closes = 0;
    toks.forEach((t, k) => {
      const prev = toks[k - 1];
      if (t.kind === 'kw' && OPENERS.has(t.value)) opens++;
      else if (t.kind === 'kw' && t.value === 'solange' && !(prev && ((prev.kind === 'kw' && prev.value === 'wiederhole') || prev.kind === 'end'))) opens++;
      else if (t.kind === 'end') closes++;
    });
    const first = toks[0];
    const dedent = first && (first.kind === 'end' || (first.kind === 'kw' && first.value === 'sonst')) ? 1 : 0;
    out.push(INDENT.repeat(Math.max(0, level - dedent)) + content);
    level = Math.max(0, level + opens - closes);
  });
  return out.join('\n');
}
