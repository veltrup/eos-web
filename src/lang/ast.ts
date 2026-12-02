// Abstract syntax tree of an EOS program.

export interface Pos {
  line: number;
  col: number;
  /** Source offsets, used to underline errors in the editor. */
  start: number;
  end: number;
}

export type ConstKind = 'color' | 'linestyle' | 'fillstyle' | 'alignment';

export type Expr =
  | { kind: 'number'; value: number; isInt: boolean; pos: Pos }
  | { kind: 'string'; value: string; pos: Pos }
  | { kind: 'bool'; value: boolean; pos: Pos }
  | { kind: 'const'; ctype: ConstKind; value: string; pos: Pos }
  | { kind: 'rgb'; hex: string; pos: Pos }
  | { kind: 'name'; name: string; pos: Pos }
  | { kind: 'self'; pos: Pos }
  | { kind: 'result'; pos: Pos }
  | { kind: 'member'; target: Expr; name: string; pos: Pos }
  | { kind: 'call'; target: Expr | null; name: string; args: Expr[]; pos: Pos }
  | { kind: 'unary'; op: '-' | 'nicht'; expr: Expr; pos: Pos }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr; pos: Pos };

export type BinaryOp = 'oder' | 'und' | '=' | '<>' | '<' | '>' | '<=' | '>=' | '+' | '-' | '*' | '/' | '^';

export type Stmt =
  | { kind: 'decl'; names: string[]; typeName: string; pos: Pos }
  | { kind: 'expr'; expr: Expr; pos: Pos }
  | { kind: 'assign'; target: Expr | null; name: string; isResult: boolean; value: Expr; pos: Pos }
  | { kind: 'if'; cond: Expr; then: Stmt[]; else: Stmt[] | null; pos: Pos; elsePos: Pos | null; endPos: Pos }
  | { kind: 'times'; count: Expr; body: Stmt[]; pos: Pos; endPos: Pos }
  | { kind: 'forever'; body: Stmt[]; pos: Pos; endPos: Pos }
  /** pre: check before body; negate: "bis" (repeat until). */
  | { kind: 'while'; cond: Expr; body: Stmt[]; pre: boolean; negate: boolean; pos: Pos; endPos: Pos }
  | { kind: 'with'; target: Expr; body: Stmt[]; pos: Pos; endPos: Pos }
  | { kind: 'breakpoint'; pos: Pos }
  | { kind: 'stop'; pos: Pos };

export interface Param {
  name: string;
  typeName: string;
  pos: Pos;
}

/** "methode" (global access) or "anweisung" (parameters only). */
export interface SubDecl {
  kind: 'method' | 'procedure';
  name: string;
  params: Param[];
  returnType: string | null;
  body: Stmt[];
  pos: Pos;
  endPos: Pos;
}

export interface ClassDecl {
  name: string;
  superName: string | null;
  properties: { names: string[]; typeName: string; pos: Pos }[];
  methods: SubDecl[];
  pos: Pos;
}

export interface ProgramAst {
  /** All top-level sequences and "programm" blocks, in order. */
  main: Stmt[];
  subs: SubDecl[];
  classes: ClassDecl[];
  imports: { files: string[]; pos: Pos }[];
}
