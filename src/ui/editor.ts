// Code editor: a transparent textarea over a syntax highlighted <pre>, with a
// gutter for line numbers, breakpoints and error markers, plus autocompletion.
import type { Pos } from '../lang/ast';
import type { EosError } from '../lang/errors';
import { tokenize } from '../lang/lexer';

export const INDENT = '   ';

export interface Completion {
  label: string;
  /** Text inserted for the completion. */
  insert: string;
  kind: 'method' | 'attribute' | 'class' | 'keyword' | 'variable' | 'function' | 'template' | 'constant';
  detail?: string;
  doc?: string;
}

export type CompletionProvider = (text: string, caret: number) => { from: number; items: Completion[] } | null;

interface Options {
  onChange(text: string): void;
  onBreakpoints(lines: Set<number>): void;
  complete: CompletionProvider;
}

/** A state of the text for undo/redo. */
interface Snapshot {
  text: string;
  start: number;
  end: number;
}

const HISTORY_LIMIT = 500;
/** Typing within this time (ms) is undone as one step. */
const GROUP_TIME = 1000;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CLOSERS: Record<string, string> = { '(': ')', '"': '"' };

export class Editor {
  readonly breakpoints = new Set<number>();
  private readonly textarea: HTMLTextAreaElement;
  private readonly pre: HTMLElement;
  private readonly gutter: HTMLElement;
  private readonly gutterInner: HTMLElement;
  private readonly popup: HTMLElement;
  private errors: EosError[] = [];
  private current: Pos | null = null;
  private lineCount = 0;
  private charWidth = 8;
  private lineHeight = 20;
  private items: Completion[] = [];
  private selected = 0;
  private completionFrom = -1;
  private readOnly = false;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private lastSnapshot: Snapshot = { text: '', start: 0, end: 0 };
  /** Kind and time of the last recorded edit, to group typing. */
  private lastEdit = { kind: '', time: 0 };

  constructor(
    root: HTMLElement,
    private readonly options: Options,
  ) {
    root.classList.add('editor');
    root.innerHTML = `
      <div class="editor-gutter"><div class="editor-gutter-inner"></div></div>
      <div class="editor-code">
        <pre class="editor-highlight" aria-hidden="true"></pre>
        <textarea class="editor-input" spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="Programmtext"></textarea>
      </div>
      <div class="editor-popup" role="listbox" hidden></div>`;
    this.textarea = root.querySelector('textarea')!;
    this.pre = root.querySelector('.editor-highlight')!;
    this.gutter = root.querySelector('.editor-gutter')!;
    this.gutterInner = root.querySelector('.editor-gutter-inner')!;
    this.popup = root.querySelector('.editor-popup')!;

    this.textarea.addEventListener('input', () => this.changed(true));
    this.textarea.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault();
        this.history(e.inputType === 'historyUndo' ? 'undo' : 'redo');
      } else this.markCaret();
    });
    this.textarea.addEventListener('scroll', () => this.syncScroll());
    this.textarea.addEventListener('keydown', (e) => this.keydown(e));
    this.textarea.addEventListener('blur', () => setTimeout(() => this.closePopup(), 150));
    this.textarea.addEventListener('click', () => this.closePopup());
    this.gutter.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-line]');
      if (el) this.toggleBreakpoint(Number(el.dataset.line));
    });
    this.popup.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-index]');
      if (el) this.accept(Number(el.dataset.index));
    });
    new ResizeObserver(() => this.measure()).observe(this.textarea);
    this.measure();
    this.render();
  }

  get value(): string {
    return this.textarea.value;
  }

  set value(text: string) {
    this.textarea.value = text.replace(/\r\n?/g, '\n').replace(/\t/g, INDENT);
    this.breakpoints.clear();
    this.options.onBreakpoints(this.breakpoints);
    this.textarea.setSelectionRange(0, 0);
    this.textarea.scrollTop = 0;
    this.undoStack = [];
    this.redoStack = [];
    this.lastSnapshot = this.snapshot();
    this.lastEdit = { kind: '', time: 0 };
    this.changed(false);
  }

  focus(): void {
    this.textarea.focus();
  }

  setReadOnly(readOnly: boolean): void {
    this.readOnly = readOnly;
    this.textarea.readOnly = readOnly;
    this.textarea.parentElement!.classList.toggle('readonly', readOnly);
  }

  setErrors(errors: EosError[]): void {
    this.errors = errors;
    this.render();
  }

  /** Marks the statement that is executed next (null to clear). */
  setCurrent(pos: Pos | null, reveal = false): void {
    if (pos === this.current || (pos && this.current && pos.start === this.current.start && pos.end === this.current.end)) return;
    this.current = pos;
    this.render();
    if (pos && reveal) this.revealLine(pos.line);
  }

  revealLine(line: number): void {
    const top = (line - 1) * this.lineHeight;
    const ta = this.textarea;
    if (top < ta.scrollTop || top + this.lineHeight > ta.scrollTop + ta.clientHeight) {
      ta.scrollTop = Math.max(0, top - ta.clientHeight / 3);
    }
  }

  /** Moves the caret to an error position. */
  select(pos: Pos): void {
    this.textarea.focus();
    this.textarea.setSelectionRange(pos.start, Math.max(pos.start, pos.end));
    this.revealLine(pos.line);
  }

  /** Undoes the last edit (uses the browser's undo stack of the text area). */
  undo(): void {
    this.history('undo');
  }

  redo(): void {
    this.history('redo');
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  private history(command: 'undo' | 'redo'): void {
    if (this.readOnly) return;
    const from = command === 'undo' ? this.undoStack : this.redoStack;
    const to = command === 'undo' ? this.redoStack : this.undoStack;
    const target = from.pop();
    if (!target) return;
    to.push(this.lastSnapshot);
    this.closePopup();
    const ta = this.textarea;
    ta.focus();
    ta.value = target.text;
    ta.setSelectionRange(target.start, target.end);
    this.lastSnapshot = target;
    this.lastEdit = { kind: '', time: 0 };
    this.render();
    this.revealCaret();
    this.options.onChange(this.value);
  }

  /** Remembers where the caret is before an edit, so that undo puts it back there. */
  private markCaret(): void {
    const ta = this.textarea;
    if (ta.value === this.lastSnapshot.text) this.lastSnapshot = this.snapshot();
  }

  private snapshot(): Snapshot {
    const ta = this.textarea;
    return { text: ta.value, start: ta.selectionStart, end: ta.selectionEnd };
  }

  /** Stores the state before the current change; continuous typing becomes one step. */
  private record(): void {
    const now = this.snapshot();
    const prev = this.lastSnapshot;
    if (now.text === prev.text) {
      this.lastSnapshot = now;
      return;
    }
    const diff = now.text.length - prev.text.length;
    const typed = diff === 1 ? now.text[now.start - 1] : '';
    const kind = diff === 1 && typed !== '\n' ? (/\s/.test(typed) ? 'space' : 'type') : diff === -1 ? 'delete' : 'other';
    const time = Date.now();
    const group =
      kind !== 'other' &&
      time - this.lastEdit.time < GROUP_TIME &&
      (kind === this.lastEdit.kind || (kind === 'space' && ['type', 'space-end'].includes(this.lastEdit.kind)));
    if (!group) {
      this.undoStack.push(prev);
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    }
    // a word ends with a space: the next word starts a new step
    this.lastEdit = { kind: kind === 'space' ? 'space-end' : kind, time };
    this.redoStack = [];
    this.lastSnapshot = now;
  }

  private revealCaret(): void {
    const ta = this.textarea;
    const line = ta.value.slice(0, ta.selectionStart).split('\n').length;
    this.revealLine(line);
  }

  /** Replaces the whole text but keeps undo possible. */
  replaceAll(text: string): void {
    const ta = this.textarea;
    this.markCaret();
    ta.focus();
    ta.select();
    if (!document.execCommand('insertText', false, text)) {
      ta.value = text;
    }
    this.changed(true);
  }

  /** Inserts text at the caret, indenting continuation lines like the current line. */
  insert(text: string): void {
    const ta = this.textarea;
    const before = ta.value.slice(0, ta.selectionStart);
    const indent = /[ ]*$/.exec(before.slice(before.lastIndexOf('\n') + 1))?.[0] ?? '';
    const lineStartsBlank = /^\s*$/.test(before.slice(before.lastIndexOf('\n') + 1));
    const body = text.replace(/\n/g, `\n${lineStartsBlank ? indent : ''}`);
    ta.focus();
    this.insertText(body);
  }

  private insertText(text: string, selectFrom?: number, selectTo?: number): void {
    const ta = this.textarea;
    this.markCaret();
    const start = ta.selectionStart;
    if (!document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
      this.changed(true);
    }
    if (selectFrom !== undefined) ta.setSelectionRange(start + selectFrom, start + (selectTo ?? selectFrom));
  }

  private toggleBreakpoint(line: number): void {
    if (this.breakpoints.has(line)) this.breakpoints.delete(line);
    else this.breakpoints.add(line);
    this.options.onBreakpoints(this.breakpoints);
    this.renderGutter();
  }

  private measure(): void {
    const style = getComputedStyle(this.textarea);
    const probe = document.createElement('span');
    probe.textContent = 'M'.repeat(100);
    probe.style.font = style.font;
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.whiteSpace = 'pre';
    document.body.append(probe);
    this.charWidth = probe.getBoundingClientRect().width / 100 || 8;
    probe.remove();
    this.lineHeight = parseFloat(style.lineHeight) || 20;
  }

  private syncScroll(): void {
    const ta = this.textarea;
    this.pre.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    this.gutterInner.style.transform = `translateY(${-ta.scrollTop}px)`;
    if (!this.popup.hidden) this.positionPopup();
  }

  private changed(fromUser: boolean): void {
    if (fromUser) this.record();
    this.render();
    if (fromUser) {
      this.options.onChange(this.value);
      this.updateCompletion(false);
    }
  }

  // --------------------------------------------------------------- render

  private render(): void {
    const text = this.textarea.value;
    const tokens = tokenize(text, true);
    const marks = this.errors.filter((e) => e.pos).map((e) => e.pos!);
    const cur = this.current;
    let html = '';
    let at = 0;
    const cls = (kind: string, value: string) => {
      switch (kind) {
        case 'kw':
          return ['wahr', 'falsch'].includes(value) ? 'tk-const' : 'tk-kw';
        case 'end':
          return 'tk-kw';
        case 'const':
        case 'color':
          return 'tk-const';
        case 'int':
        case 'real':
          return 'tk-num';
        case 'string':
          return 'tk-str';
        case 'comment':
          return 'tk-comment';
        case 'invalid':
          return 'tk-invalid';
        case 'op':
          return 'tk-op';
        default:
          return 'tk-id';
      }
    };
    for (const t of tokens) {
      if (t.kind === 'eof') break;
      if (t.start > at) html += esc(text.slice(at, t.start));
      let c = cls(t.kind, t.value);
      if (marks.some((m) => t.start < Math.max(m.end, m.start + 1) && t.end > m.start)) c += ' tk-error';
      if (cur && t.start >= cur.start && t.end <= Math.max(cur.end, cur.start + 1)) c += ' tk-exec';
      html += `<span class="${c}">${esc(t.text)}</span>`;
      at = t.end;
    }
    html += esc(text.slice(at));
    // wrap lines so that the current and erroneous lines can get a background
    const errorLines = new Set(this.errors.map((e) => e.pos?.line).filter((l): l is number => !!l));
    const lines = html.split('\n');
    this.lineCount = lines.length;
    this.pre.innerHTML = lines
      .map((l, i) => {
        const n = i + 1;
        const c = ['line'];
        if (cur && n === cur.line) c.push('line-exec');
        if (errorLines.has(n)) c.push('line-error');
        return `<div class="${c.join(' ')}">${l || ' '}</div>`;
      })
      .join('');
    this.renderGutter();
    this.syncScroll();
  }

  private renderGutter(): void {
    const messages = new Map<number, string[]>();
    for (const e of this.errors) {
      if (!e.pos) continue;
      const list = messages.get(e.pos.line) ?? [];
      list.push(e.message);
      messages.set(e.pos.line, list);
    }
    let html = '';
    for (let n = 1; n <= this.lineCount; n++) {
      const c = ['gutter-line'];
      if (this.breakpoints.has(n)) c.push('has-breakpoint');
      if (this.current?.line === n) c.push('is-current');
      const msg = messages.get(n);
      if (msg) c.push('has-error');
      const title = msg ? ` title="${esc(msg.join('\n'))}"` : ' title="Haltepunkt setzen/entfernen"';
      html += `<div class="${c.join(' ')}" data-line="${n}"${title}><span class="bp" aria-hidden="true"></span>${n}</div>`;
    }
    this.gutterInner.innerHTML = html;
  }

  // ---------------------------------------------------------------- keys

  private keydown(e: KeyboardEvent): void {
    const ta = this.textarea;
    if (!this.popup.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = this.items.length;
        this.selected = (this.selected + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        this.renderPopup();
        return;
      }
      const typed = ta.value.slice(this.completionFrom, ta.selectionStart).toLowerCase();
      const exact = this.items[this.selected]?.label.toLowerCase() === typed;
      if (e.key === 'Enter' && exact) {
        // the word is complete already: Enter starts a new line
        this.closePopup();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        this.accept(this.selected);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closePopup();
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')) {
      // same keys on every platform: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z
      e.preventDefault();
      this.history(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (this.readOnly) return;
    if ((e.ctrlKey || e.metaKey) && e.key === ' ') {
      e.preventDefault();
      this.updateCompletion(true);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      this.indentSelection(e.shiftKey);
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      const before = ta.value.slice(0, ta.selectionStart);
      const line = before.slice(before.lastIndexOf('\n') + 1);
      let indent = /^ */.exec(line)![0];
      const trimmed = line.trim().toLowerCase();
      if (/^(wiederhole|solange|wenn|sonst|für|programm|methode|anweisung|klasse)\b/.test(trimmed) && !/\*\S+/.test(trimmed)) indent += INDENT;
      this.insertText(`\n${indent}`);
      return;
    }
    if (CLOSERS[e.key] && ta.selectionStart === ta.selectionEnd && !e.ctrlKey) {
      const next = ta.value[ta.selectionStart];
      if (e.key === '"' && next === '"') {
        e.preventDefault();
        ta.setSelectionRange(ta.selectionStart + 1, ta.selectionStart + 1);
        return;
      }
      if (!next || /[\s)]/.test(next)) {
        e.preventDefault();
        this.insertText(e.key + CLOSERS[e.key], 1);
        return;
      }
    }
    if (e.key === ')' && ta.value[ta.selectionStart] === ')' && ta.selectionStart === ta.selectionEnd) {
      e.preventDefault();
      ta.setSelectionRange(ta.selectionStart + 1, ta.selectionStart + 1);
    }
  }

  private indentSelection(outdent: boolean): void {
    const ta = this.textarea;
    const { selectionStart: s, selectionEnd: e, value } = ta;
    if (s === e && !outdent) {
      this.insertText(INDENT);
      return;
    }
    const lineStart = value.lastIndexOf('\n', s - 1) + 1;
    const lineEnd = e > s && value[e - 1] === '\n' ? e - 1 : e;
    const block = value.slice(lineStart, lineEnd);
    const changed = block
      .split('\n')
      .map((l) => (outdent ? l.replace(/^ {1,3}/, '') : INDENT + l))
      .join('\n');
    ta.setSelectionRange(lineStart, lineEnd);
    this.insertText(changed);
    ta.setSelectionRange(lineStart, lineStart + changed.length);
  }

  // ---------------------------------------------------------- completion

  private updateCompletion(explicit: boolean): void {
    const ta = this.textarea;
    if (ta.selectionStart !== ta.selectionEnd) return this.closePopup();
    const caret = ta.selectionStart;
    const before = ta.value.slice(0, caret);
    const word = /[\p{L}\p{N}_]*$/u.exec(before)![0];
    const afterDot = before[before.length - word.length - 1] === '.';
    if (!explicit && !afterDot && word.length < 2) return this.closePopup();
    const result = this.options.complete(ta.value, caret);
    if (!result || result.items.length === 0) return this.closePopup();
    if (!explicit && result.items.length === 1 && result.items[0].label.toLowerCase() === word.toLowerCase()) return this.closePopup();
    this.items = result.items.slice(0, 60);
    this.completionFrom = result.from;
    this.selected = 0;
    this.popup.hidden = false;
    this.renderPopup();
    this.positionPopup();
  }

  private renderPopup(): void {
    const icon: Record<Completion['kind'], string> = {
      method: 'M',
      attribute: 'A',
      class: 'K',
      keyword: 'S',
      variable: 'V',
      function: 'F',
      template: 'T',
      constant: 'C',
    };
    const sel = this.items[this.selected];
    this.popup.innerHTML =
      `<ul>${this.items
        .map(
          (c, i) =>
            `<li data-index="${i}" class="${i === this.selected ? 'selected' : ''}" role="option" aria-selected="${i === this.selected}"><span class="ac-icon ac-${c.kind}">${icon[c.kind]}</span><span class="ac-label">${esc(c.label)}</span>${c.detail ? `<span class="ac-detail">${esc(c.detail)}</span>` : ''}</li>`,
        )
        .join('')}</ul>` + (sel?.doc ? `<div class="ac-doc">${sel.doc}</div>` : '');
    this.popup.querySelector('li.selected')?.scrollIntoView({ block: 'nearest' });
  }

  private positionPopup(): void {
    const ta = this.textarea;
    const before = ta.value.slice(0, this.completionFrom >= 0 ? this.completionFrom : ta.selectionStart);
    const line = before.split('\n').length;
    const col = before.length - before.lastIndexOf('\n') - 1;
    const style = getComputedStyle(ta);
    const padL = parseFloat(style.paddingLeft);
    const padT = parseFloat(style.paddingTop);
    const codeLeft = (ta.parentElement as HTMLElement).offsetLeft;
    let x = codeLeft + padL + col * this.charWidth - ta.scrollLeft;
    let y = padT + line * this.lineHeight - ta.scrollTop + 2;
    const root = this.popup.parentElement!;
    const maxX = root.clientWidth - this.popup.offsetWidth - 4;
    x = Math.max(4, Math.min(x, maxX));
    if (y + this.popup.offsetHeight > root.clientHeight) y = Math.max(4, y - this.lineHeight - this.popup.offsetHeight - 4);
    this.popup.style.left = `${x}px`;
    this.popup.style.top = `${y}px`;
  }

  private closePopup(): void {
    this.popup.hidden = true;
    this.items = [];
  }

  private accept(index: number): void {
    const item = this.items[index];
    if (!item) return;
    const ta = this.textarea;
    const caret = ta.selectionStart;
    const word = /[\p{L}\p{N}_]*/u.exec(ta.value.slice(caret))![0];
    ta.setSelectionRange(this.completionFrom, caret + word.length);
    this.closePopup();
    let text = item.insert;
    // select the first parameter of a method template
    const open = text.indexOf('(');
    const close = text.lastIndexOf(')');
    if (item.kind === 'template' || item.insert.includes('\n')) {
      this.insert(text);
      return;
    }
    if (open >= 0 && close > open + 1) {
      const firstEnd = text.slice(open + 1, close).search(/[,]/);
      const end = firstEnd < 0 ? close : open + 1 + firstEnd;
      this.insertText(text, open + 1, end);
    } else {
      if (open >= 0 && close === open + 1) text = text.slice(0, close + 1);
      this.insertText(text);
    }
  }
}
