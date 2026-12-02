// Tokenizer for the EOS language (case-insensitive, German keywords).

export type TokenKind =
  | 'kw' // keyword, value = lower-case keyword
  | 'end' // block end like "*wiederhole", value = keyword without star
  | 'const' // literal constant word (colors, line styles, fill styles, alignments)
  | 'ident'
  | 'int'
  | 'real'
  | 'string'
  | 'color' // #RRGGBB or #RRGGBBAA
  | 'op'
  | 'comment'
  | 'invalid'
  | 'eof';

export interface Token {
  kind: TokenKind;
  /** Normalized value: lower-case for words, unescaped text for strings. */
  value: string;
  /** Original source text. */
  text: string;
  start: number;
  end: number;
  line: number;
  col: number;
}

export const KEYWORDS = new Set([
  'einfügen', 'programm', 'anweisung', 'methode', 'wiederhole', 'mal', 'immer', 'bis',
  'wenn', 'dann', 'sonst', 'für', 'klasse', 'erweitert', 'selbst', 'solange', 'tue',
  'wahr', 'falsch', 'ergebnis', 'haltepunkt', 'beenden', 'oder', 'und', 'nicht',
]);

export const END_KEYWORDS = new Set([
  'einfügen', 'programm', 'anweisung', 'methode', 'wiederhole', 'wenn', 'für', 'klasse', 'solange',
]);

export const COLOR_CONSTANTS = new Set([
  'gelb', 'rot', 'grün', 'blau', 'weiß', 'schwarz', 'braun', 'hellblau', 'hellgrün', 'grau', 'hellgrau',
]);
export const LINESTYLE_CONSTANTS = new Set([
  'gestrichelt', 'durchgezogen', 'gepunktelt', 'gestrichpunktelt', 'unsichtbar',
]);
export const FILLSTYLE_CONSTANTS = new Set(['ausgemalt', 'schraffiert', 'kariert', 'durchsichtig']);
export const ALIGNMENT_CONSTANTS = new Set([
  'zentriert', 'linksbündig', 'rechtsbündig', 'obenbündig', 'untenbündig',
]);

export function constantKind(word: string): 'color' | 'linestyle' | 'fillstyle' | 'alignment' | null {
  if (COLOR_CONSTANTS.has(word)) return 'color';
  if (LINESTYLE_CONSTANTS.has(word)) return 'linestyle';
  if (FILLSTYLE_CONSTANTS.has(word)) return 'fillstyle';
  if (ALIGNMENT_CONSTANTS.has(word)) return 'alignment';
  return null;
}

const LETTER = /[\p{L}$_]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}$_]/u;
const DIGIT = /[0-9]/;
const HEX = /[0-9a-fA-F]/;

const OPERATORS = [':=', '<=', '>=', '<>', '(', ')', ';', ':', ',', '.', '>', '<', '=', '+', '-', '*', '/', '^'];

/**
 * Splits the source into tokens. Never throws: unknown characters become
 * 'invalid' tokens so that the editor can still highlight broken code.
 * Comments are included as 'comment' tokens when keepComments is set.
 */
export function tokenize(src: string, keepComments = false): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let lineStart = 0;

  const push = (kind: TokenKind, value: string, start: number, startLine: number, startCol: number) => {
    tokens.push({ kind, value, text: src.slice(start, i), start, end: i, line: startLine, col: startCol });
  };
  const advanceLines = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (src.charCodeAt(k) === 10) {
        line++;
        lineStart = k + 1;
      }
    }
  };

  while (i < src.length) {
    const c = src[i];
    const start = i;
    const startLine = line;
    const startCol = i - lineStart + 1;

    // whitespace
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === ' ') {
      i++;
      continue;
    }
    if (c === '\n') {
      i++;
      line++;
      lineStart = i;
      continue;
    }

    // comments
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      if (keepComments) push('comment', '', start, startLine, startCol);
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      const stop = close < 0 ? src.length : close + 2;
      i = stop;
      if (keepComments) push('comment', '', start, startLine, startCol);
      advanceLines(start, stop);
      continue;
    }
    if (c === '{') {
      const close = src.indexOf('}', i + 1);
      const stop = close < 0 ? src.length : close + 1;
      i = stop;
      if (keepComments) push('comment', '', start, startLine, startCol);
      advanceLines(start, stop);
      continue;
    }

    // block end "*keyword"
    if (c === '*' && i + 1 < src.length && LETTER.test(src[i + 1])) {
      let j = i + 1;
      while (j < src.length && LETTER_OR_DIGIT.test(src[j])) j++;
      const word = src.slice(i + 1, j).toLowerCase();
      if (END_KEYWORDS.has(word)) {
        i = j;
        push('end', word, start, startLine, startCol);
        continue;
      }
    }

    // words
    if (LETTER.test(c)) {
      while (i < src.length && LETTER_OR_DIGIT.test(src[i])) i++;
      const word = src.slice(start, i).toLowerCase();
      if (KEYWORDS.has(word)) push('kw', word, start, startLine, startCol);
      else if (constantKind(word)) push('const', word, start, startLine, startCol);
      else push('ident', word, start, startLine, startCol);
      continue;
    }

    // numbers
    if (DIGIT.test(c) || (c === '.' && DIGIT.test(src[i + 1] ?? ''))) {
      let isReal = false;
      while (i < src.length && DIGIT.test(src[i])) i++;
      if (src[i] === '.' && !(LETTER.test(src[i + 1] ?? ''))) {
        isReal = true;
        i++;
        while (i < src.length && DIGIT.test(src[i])) i++;
      }
      if ((src[i] === 'e' || src[i] === 'E') &&
        (DIGIT.test(src[i + 1] ?? '') || ((src[i + 1] === '+' || src[i + 1] === '-') && DIGIT.test(src[i + 2] ?? '')))) {
        isReal = true;
        i += 2;
        while (i < src.length && DIGIT.test(src[i])) i++;
      }
      push(isReal ? 'real' : 'int', src.slice(start, i), start, startLine, startCol);
      continue;
    }

    // strings
    if (c === '"' || c === "'") {
      i++;
      let value = '';
      let closed = false;
      while (i < src.length && src[i] !== '\n') {
        const ch = src[i];
        if (ch === c) {
          i++;
          closed = true;
          break;
        }
        if (ch === '\\' && i + 1 < src.length) {
          const esc = src[i + 1];
          value += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
          i += 2;
          continue;
        }
        value += ch;
        i++;
      }
      push(closed ? 'string' : 'invalid', value, start, startLine, startCol);
      continue;
    }

    // color literal
    if (c === '#') {
      let j = i + 1;
      while (j < src.length && HEX.test(src[j]) && j - i <= 8) j++;
      const len = j - i - 1;
      if (len === 6 || len === 8) {
        i = j;
        push('color', src.slice(start + 1, i).toUpperCase(), start, startLine, startCol);
        continue;
      }
    }

    // operators
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (op) {
      i += op.length;
      push('op', op, start, startLine, startCol);
      continue;
    }

    i++;
    push('invalid', c, start, startLine, startCol);
  }
  tokens.push({ kind: 'eof', value: '', text: '', start: src.length, end: src.length, line, col: src.length - lineStart + 1 });
  return tokens;
}
