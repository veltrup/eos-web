// Recursive descent parser following the EOS 2 grammar (see help page "Grammatik").
import type { BinaryOp, ClassDecl, Expr, Param, Pos, ProgramAst, Stmt, SubDecl } from './ast';
import { EosError } from './errors';
import { constantKind, type Token, tokenize } from './lexer';

const TOKEN_LABEL: Record<string, string> = {
  eof: 'Ende der Datei',
  ident: 'Name',
  int: 'Zahl',
  real: 'Zahl',
  string: 'Zeichenkette',
  color: 'Farbe',
};

function describe(t: Token): string {
  if (t.kind === 'eof') return 'Ende der Datei';
  return `„${t.text}“`;
}

function posOf(t: Token): Pos {
  return { line: t.line, col: t.col, start: t.start, end: t.end };
}

function span(a: Pos, b: Pos): Pos {
  return { line: a.line, col: a.col, start: a.start, end: Math.max(a.end, b.end) };
}

class Parser {
  private i = 0;

  constructor(private readonly tokens: Token[]) {}

  private get t(): Token {
    return this.tokens[this.i];
  }

  private peek(n = 1): Token {
    return this.tokens[Math.min(this.i + n, this.tokens.length - 1)];
  }

  private next(): Token {
    const t = this.tokens[this.i];
    if (this.i < this.tokens.length - 1) this.i++;
    return t;
  }

  private isKw(value: string, t = this.t): boolean {
    return t.kind === 'kw' && t.value === value;
  }

  private isOp(value: string, t = this.t): boolean {
    return t.kind === 'op' && t.value === value;
  }

  private isEnd(value: string, t = this.t): boolean {
    return t.kind === 'end' && t.value === value;
  }

  private fail(expected: string[]): never {
    const t = this.t;
    throw new EosError(
      `In Zeile ${t.line} wurde ${describe(t)} angetroffen. Erwartet wurde: ${expected.join(', ')}.`,
      posOf(t),
      'syntax',
    );
  }

  private expectKw(value: string): Token {
    if (!this.isKw(value)) this.fail([`„${value}“`]);
    return this.next();
  }

  private expectOp(value: string): Token {
    if (!this.isOp(value)) this.fail([`„${value}“`]);
    return this.next();
  }

  private expectEnd(value: string): Token {
    if (!this.isEnd(value)) this.fail([`„*${value}“`]);
    return this.next();
  }

  private expectIdent(): Token {
    if (this.t.kind !== 'ident') this.fail([TOKEN_LABEL.ident]);
    return this.next();
  }

  // ---------------------------------------------------------------- program

  parseProgram(): ProgramAst {
    const program: ProgramAst = { main: [], subs: [], classes: [], imports: [] };
    for (;;) {
      program.main.push(...this.parseSequence());
      const t = this.t;
      if (t.kind === 'eof') break;
      if (this.isKw('programm')) {
        this.next();
        program.main.push(...this.parseSequence());
        this.expectEnd('programm');
      } else if (this.isKw('methode') || this.isKw('anweisung')) {
        program.subs.push(this.parseSub(t.value === 'methode' ? 'method' : 'procedure'));
      } else if (this.isKw('klasse')) {
        program.classes.push(this.parseClass());
      } else if (this.isKw('einfügen')) {
        const start = this.next();
        const files: string[] = [];
        do {
          if (this.t.kind !== 'string') this.fail([TOKEN_LABEL.string]);
          files.push(this.next().value);
        } while (this.isOp(',') && this.next());
        this.expectEnd('einfügen');
        program.imports.push({ files, pos: posOf(start) });
      } else {
        this.fail(['eine Anweisung', '„programm“', '„methode“', '„anweisung“', '„klasse“']);
      }
    }
    return program;
  }

  private parseSub(kind: 'method' | 'procedure'): SubDecl {
    const start = this.next();
    const name = this.expectIdent();
    const params: Param[] = [];
    if (this.isOp('(')) {
      this.next();
      if (!this.isOp(')')) {
        for (;;) {
          const names: Token[] = [this.expectIdent()];
          while (this.isOp(',')) {
            this.next();
            names.push(this.expectIdent());
          }
          this.expectOp(':');
          const type = this.expectIdent();
          for (const n of names) params.push({ name: n.value, typeName: type.value, pos: posOf(n) });
          if (this.isOp(',')) {
            this.next();
            continue;
          }
          break;
        }
      }
      this.expectOp(')');
    }
    let returnType: string | null = null;
    if (this.isOp(':')) {
      this.next();
      returnType = this.expectIdent().value;
    }
    const body = this.parseSequence();
    const end = this.expectEnd(kind === 'method' ? 'methode' : 'anweisung');
    return { kind, name: name.value, params, returnType, body, pos: span(posOf(start), posOf(name)), endPos: posOf(end) };
  }

  private parseClass(): ClassDecl {
    const start = this.next();
    const name = this.expectIdent();
    let superName: string | null = null;
    if (this.isKw('erweitert')) {
      this.next();
      superName = this.expectIdent().value;
    }
    const cls: ClassDecl = { name: name.value, superName, properties: [], methods: [], pos: span(posOf(start), posOf(name)) };
    for (;;) {
      if (this.isKw('methode')) {
        cls.methods.push(this.parseSub('method'));
      } else if (this.t.kind === 'ident') {
        const first = this.next();
        const names = [first.value];
        while (this.isOp(',')) {
          this.next();
          names.push(this.expectIdent().value);
        }
        this.expectOp(':');
        const type = this.expectIdent();
        cls.properties.push({ names, typeName: type.value, pos: span(posOf(first), posOf(type)) });
      } else {
        break;
      }
    }
    this.expectEnd('klasse');
    return cls;
  }

  // ------------------------------------------------------------- statements

  private startsStatement(t = this.t): boolean {
    if (t.kind === 'ident') return true;
    if (t.kind !== 'kw') return false;
    return ['wiederhole', 'solange', 'wenn', 'für', 'selbst', 'ergebnis', 'haltepunkt', 'beenden'].includes(t.value);
  }

  parseSequence(): Stmt[] {
    const stmts: Stmt[] = [];
    while (this.startsStatement()) stmts.push(this.parseStatement());
    return stmts;
  }

  private parseStatement(): Stmt {
    const t = this.t;
    if (t.kind === 'kw') {
      switch (t.value) {
        case 'wiederhole':
          return this.parseRepeat();
        case 'solange': {
          this.next();
          const cond = this.parseExpression();
          this.expectKw('tue');
          const body = this.parseSequence();
          const end = this.expectEnd('solange');
          return { kind: 'while', cond, body, pre: true, negate: false, pos: span(posOf(t), cond.pos), endPos: posOf(end) };
        }
        case 'wenn': {
          this.next();
          const cond = this.parseExpression();
          this.expectKw('dann');
          const then = this.parseSequence();
          let els: Stmt[] | null = null;
          let elsePos: Pos | null = null;
          if (this.isKw('sonst')) {
            elsePos = posOf(this.next());
            els = this.parseSequence();
          }
          const end = this.expectEnd('wenn');
          return { kind: 'if', cond, then, else: els, pos: span(posOf(t), cond.pos), elsePos, endPos: posOf(end) };
        }
        case 'für': {
          this.next();
          const target = this.parseExpression();
          const body = this.parseSequence();
          const end = this.expectEnd('für');
          return { kind: 'with', target, body, pos: span(posOf(t), target.pos), endPos: posOf(end) };
        }
        case 'haltepunkt':
          this.next();
          return { kind: 'breakpoint', pos: posOf(t) };
        case 'beenden':
          this.next();
          return { kind: 'stop', pos: posOf(t) };
        default:
          break;
      }
    }
    if (t.kind === 'ident' && (this.isOp(',', this.peek()) || this.isOp(':', this.peek()))) {
      return this.parseDeclaration();
    }
    return this.parseCommand();
  }

  private parseDeclaration(): Stmt {
    const first = this.next();
    const names = [first.value];
    while (this.isOp(',')) {
      this.next();
      names.push(this.expectIdent().value);
    }
    this.expectOp(':');
    const type = this.expectIdent();
    return { kind: 'decl', names, typeName: type.value, pos: span(posOf(first), posOf(type)) };
  }

  private parseRepeat(): Stmt {
    const start = this.next();
    if (this.isKw('immer')) {
      const head = this.next();
      const body = this.parseSequence();
      const end = this.expectEnd('wiederhole');
      return { kind: 'forever', body, pos: span(posOf(start), posOf(head)), endPos: posOf(end) };
    }
    if (this.isKw('bis') || this.isKw('solange')) {
      const negate = this.next().value === 'bis';
      const cond = this.parseExpression();
      const body = this.parseSequence();
      const end = this.expectEnd('wiederhole');
      return { kind: 'while', cond, body, pre: true, negate, pos: span(posOf(start), cond.pos), endPos: posOf(end) };
    }
    // "wiederhole <n> mal" or "wiederhole ... *wiederhole solange <cond>"
    const save = this.i;
    let count: Expr | null = null;
    try {
      count = this.parseExpression();
      if (!this.isKw('mal')) count = null;
    } catch {
      count = null;
    }
    if (count) {
      this.next();
      const body = this.parseSequence();
      const end = this.expectEnd('wiederhole');
      return { kind: 'times', count, body, pos: span(posOf(start), count.pos), endPos: posOf(end) };
    }
    this.i = save;
    const body = this.parseSequence();
    const end = this.expectEnd('wiederhole');
    this.expectKw('solange');
    const cond = this.parseExpression();
    return { kind: 'while', cond, body, pre: false, negate: false, pos: posOf(start), endPos: span(posOf(end), cond.pos) };
  }

  private parseCommand(): Stmt {
    const t = this.t;
    let expr: Expr;
    if (t.kind === 'ident') {
      expr = this.parseNameOrCall(null);
    } else if (this.isKw('selbst')) {
      expr = { kind: 'self', pos: posOf(this.next()) };
    } else if (this.isKw('ergebnis')) {
      expr = { kind: 'result', pos: posOf(this.next()) };
    } else {
      this.fail(['eine Anweisung']);
    }
    expr = this.parsePostfix(expr);
    if (this.isOp(':=') || this.isOp('=')) {
      this.next();
      const value = this.parseExpression();
      const pos = span(expr.pos, value.pos);
      if (expr.kind === 'name') return { kind: 'assign', target: null, name: expr.name, isResult: false, value, pos };
      if (expr.kind === 'result') return { kind: 'assign', target: null, name: 'ergebnis', isResult: true, value, pos };
      if (expr.kind === 'member') return { kind: 'assign', target: expr.target, name: expr.name, isResult: false, value, pos };
      throw new EosError(`In Zeile ${expr.pos.line} kann diesem Ausdruck nichts zugewiesen werden.`, expr.pos, 'syntax');
    }
    return { kind: 'expr', expr, pos: expr.pos };
  }

  // ------------------------------------------------------------ expressions

  private parseNameOrCall(target: Expr | null): Expr {
    const name = this.expectIdent();
    if (this.isOp('(')) {
      const args = this.parseArguments();
      const end = this.tokens[this.i - 1];
      const startPos = target ? target.pos : posOf(name);
      return { kind: 'call', target, name: name.value, args, pos: span(startPos, posOf(end)) };
    }
    if (target) return { kind: 'member', target, name: name.value, pos: span(target.pos, posOf(name)) };
    return { kind: 'name', name: name.value, pos: posOf(name) };
  }

  private parseArguments(): Expr[] {
    this.expectOp('(');
    const args: Expr[] = [];
    if (!this.isOp(')')) {
      args.push(this.parseExpression());
      while (this.isOp(',')) {
        this.next();
        args.push(this.parseExpression());
      }
    }
    this.expectOp(')');
    return args;
  }

  private parsePostfix(expr: Expr): Expr {
    while (this.isOp('.')) {
      this.next();
      expr = this.parseNameOrCall(expr);
    }
    return expr;
  }

  parseExpression(): Expr {
    let left = this.parseAnd();
    while (this.isKw('oder')) {
      this.next();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'oder', left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEquality();
    while (this.isKw('und')) {
      this.next();
      const right = this.parseEquality();
      left = { kind: 'binary', op: 'und', left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parseEquality(): Expr {
    const left = this.parseRelational();
    if (this.isOp('=') || this.isOp('<>')) {
      const op = this.next().value as BinaryOp;
      const right = this.parseRelational();
      return { kind: 'binary', op, left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parseRelational(): Expr {
    const left = this.parseAdditive();
    if (this.isOp('<') || this.isOp('>') || this.isOp('<=') || this.isOp('>=')) {
      const op = this.next().value as BinaryOp;
      const right = this.parseAdditive();
      return { kind: 'binary', op, left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.next().value as BinaryOp;
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op, left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    while (this.isOp('*') || this.isOp('/')) {
      const op = this.next().value as BinaryOp;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.isOp('-') || this.isKw('nicht')) {
      const t = this.next();
      const expr = this.parsePow();
      return { kind: 'unary', op: t.value === '-' ? '-' : 'nicht', expr, pos: span(posOf(t), expr.pos) };
    }
    return this.parsePow();
  }

  private parsePow(): Expr {
    const left = this.parsePrimary();
    if (this.isOp('^')) {
      this.next();
      const right = this.parsePow();
      return { kind: 'binary', op: '^', left, right, pos: span(left.pos, right.pos) };
    }
    return left;
  }

  private parsePrimary(): Expr {
    const t = this.t;
    let expr: Expr;
    switch (t.kind) {
      case 'int':
      case 'real':
        this.next();
        expr = { kind: 'number', value: Number(t.value), isInt: t.kind === 'int', pos: posOf(t) };
        break;
      case 'string':
        this.next();
        expr = { kind: 'string', value: t.value, pos: posOf(t) };
        break;
      case 'color':
        this.next();
        expr = { kind: 'rgb', hex: t.value, pos: posOf(t) };
        break;
      case 'const': {
        this.next();
        const ctype = constKindOf(t.value);
        expr = { kind: 'const', ctype, value: t.value, pos: posOf(t) };
        break;
      }
      case 'ident':
        expr = this.parseNameOrCall(null);
        break;
      case 'kw':
        if (t.value === 'wahr' || t.value === 'falsch') {
          this.next();
          expr = { kind: 'bool', value: t.value === 'wahr', pos: posOf(t) };
        } else if (t.value === 'selbst') {
          this.next();
          expr = { kind: 'self', pos: posOf(t) };
        } else if (t.value === 'ergebnis') {
          this.next();
          expr = { kind: 'result', pos: posOf(t) };
        } else {
          this.fail(['ein Ausdruck']);
        }
        break;
      case 'op':
        if (t.value === '(') {
          this.next();
          expr = this.parseExpression();
          this.expectOp(')');
          break;
        }
        this.fail(['ein Ausdruck']);
        break;
      default:
        this.fail(['ein Ausdruck']);
    }
    return this.parsePostfix(expr);
  }
}

function constKindOf(word: string) {
  const kind = constantKind(word);
  if (!kind) throw new Error(`not a constant: ${word}`);
  return kind;
}

/** Parses an EOS program. Throws EosError on the first syntax error. */
export function parse(source: string): ProgramAst {
  const tokens = tokenize(source);
  const invalid = tokens.find((t) => t.kind === 'invalid');
  if (invalid) {
    const text = invalid.text.startsWith('"') || invalid.text.startsWith("'")
      ? `In Zeile ${invalid.line} ist eine Zeichenkette nicht abgeschlossen.`
      : `Das Zeichen „${invalid.text}“ in Zeile ${invalid.line} ist unbekannt.`;
    throw new EosError(text, posOf(invalid), 'syntax');
  }
  return new Parser(tokens).parseProgram();
}
