// Static checking (as in the original EOS: names, types, overloads) and
// translation of the AST into generator based closures. Every statement and
// every loop iteration yields a Step, which lets the runner execute programs
// in slices (speed control, pause, single step, breakpoints).
import type { ClassDecl, Expr, Pos, ProgramAst, Stmt, SubDecl } from './ast';
import { EosError, msg } from './errors';
import { parse } from './parser';
import { EosLibError } from '../runtime/figures';
import {
  BOOLEAN,
  castTo,
  checkType,
  COLOR,
  createValue,
  EType,
  FIGURE,
  FILLSTYLE,
  type Host,
  INTEGER,
  isBoolean,
  isNumber,
  LINESTYLE,
  ALIGNMENT,
  mergeNumbers,
  REAL,
  signature,
  STRING,
  type SystemMethod,
  systemFunction,
  systemType,
  toEosString,
  toInt,
  UNKNOWN,
  UObject,
  type UserMethod,
  unwrap,
  VOID,
  WINDOW,
} from '../runtime/library';
import { Color, NAMED_COLORS } from '../runtime/values';

export interface Step {
  pos: Pos;
  breakpoint: boolean;
}

export type Gen<T> = Generator<Step, T, undefined>;

export interface Frame {
  locals: Map<string, unknown>;
  globals: Map<string, unknown>;
}

interface CExpr {
  type: EType;
  sync?: (f: Frame) => unknown;
  gen?: (f: Frame) => Gen<unknown>;
}

type CStmt = (f: Frame) => Gen<void>;

interface VarInfo {
  type: EType;
  global: boolean;
}

interface Ctx {
  vars: Map<string, VarInfo>;
  /** Target of an enclosing "für" block or "selbst" in class methods. */
  with: CExpr | null;
  /** Declared figures are added to the implicit window. */
  autoWindow: boolean;
  /** Declarations create global variables (main program). */
  global: boolean;
}

interface SubInfo {
  decl: SubDecl;
  params: EType[];
  ret: EType;
  body: CStmt | null;
}

export const WINDOW_VAR = '#fenster';
const RESULT_VAR = '#ergebnis';
const SELF_VAR = '#selbst';
const DEFAULT_WINDOW_NAME = 'fenster';
const MAX_DEPTH = 1000;

/** Thrown by "beenden". */
export class StopSignal extends Error {}

/** Mutable runtime state shared by all compiled closures of one program. */
interface Runtime {
  host: Host | null;
  depth: number;
}

function runtimeError(text: string): EosError {
  return new EosError(text, null, 'runtime');
}

const VOID_EXPR: CExpr = { type: UNKNOWN, sync: () => undefined };

// --------------------------------------------------------------- lifting

function lift1(type: EType, a: CExpr, fn: (x: unknown) => unknown): CExpr {
  const sa = a.sync;
  if (sa) return { type, sync: (f) => fn(sa(f)) };
  return {
    type,
    gen: function* (f) {
      return fn(yield* a.gen!(f));
    },
  };
}

function lift2(type: EType, a: CExpr, b: CExpr, fn: (x: unknown, y: unknown) => unknown): CExpr {
  const sa = a.sync;
  const sb = b.sync;
  if (sa && sb) return { type, sync: (f) => fn(sa(f), sb(f)) };
  return {
    type,
    gen: function* (f) {
      const x = sa ? sa(f) : yield* a.gen!(f);
      const y = sb ? sb(f) : yield* b.gen!(f);
      return fn(x, y);
    },
  };
}

function* evalAll(args: CExpr[], f: Frame): Gen<unknown[]> {
  const vals: unknown[] = [];
  for (const a of args) vals.push(a.sync ? a.sync(f) : yield* a.gen!(f));
  return vals;
}

function liftN(type: EType, args: CExpr[], fn: (vals: unknown[]) => unknown): CExpr {
  if (args.every((a) => a.sync)) {
    const s = args.map((a) => a.sync!);
    return { type, sync: (f) => fn(s.map((x) => x(f))) };
  }
  return {
    type,
    gen: function* (f) {
      return fn(yield* evalAll(args, f));
    },
  };
}

function* evalExpr(e: CExpr, f: Frame): Gen<unknown> {
  return e.sync ? e.sync(f) : yield* e.gen!(f);
}

// ---------------------------------------------------------- invocation

function invokeSystem(m: SystemMethod, target: unknown, args: unknown[], argTypes: EType[]): unknown {
  const obj = unwrap(target);
  if (obj === null || obj === undefined) throw runtimeError(msg('AccessNull'));
  const conv = args.map((a, i) => unwrap(castTo(m.params[i], argTypes[i], a)));
  const fn = (obj as Record<string, unknown>)[m.javaName];
  if (typeof fn !== 'function') throw runtimeError(msg('MethodNotFound', m.name));
  try {
    return (fn as (...a: unknown[]) => unknown).apply(obj, conv);
  } catch (e) {
    if (e instanceof EosLibError) throw runtimeError(e.message);
    throw e;
  }
}

function findUserMethod(cls: EType, sig: string): UserMethod | null {
  for (let t: EType | null = cls; t && t.isUser; t = t.sup) {
    const m = t.methods.get(sig);
    if (m && m.kind === 'user') return m;
  }
  return null;
}

function describeArgs(types: EType[]): string {
  return `(${types.map(String).join(',')})`;
}

function describeMethod(name: string, params: EType[], ret: EType): string {
  return `${name}${describeArgs(params)}${ret !== VOID ? `:${ret}` : ''}`;
}

// ------------------------------------------------------------- compiler

export interface CompiledProgram {
  /** Starts a new execution; the returned generator yields one Step per statement. */
  start(host: Host): Execution;
  autoWindow: boolean;
}

export interface Execution {
  gen: Gen<void>;
  /** Global variables (for the variable inspector), keyed by lower case name. */
  globals: Map<string, unknown>;
  globalTypes: Map<string, EType>;
}

export interface CompileOptions {
  /** Supplies the source of files referenced by "einfügen". */
  resolveImport?: (name: string) => string | null;
}

export interface CompileResult {
  errors: EosError[];
  program: CompiledProgram | null;
  ast: ProgramAst | null;
}

class Compiler {
  readonly errors: EosError[] = [];
  private readonly rt: Runtime = { host: null, depth: 0 };
  private readonly classes = new Map<string, EType>();
  private readonly subs = new Map<string, SubInfo>();
  private autoWindow = false;

  constructor(private readonly ast: ProgramAst) {}

  private error(pos: Pos | null, key: string, ...args: unknown[]): void {
    this.errors.push(new EosError(msg(key, ...args), pos, 'compile'));
  }

  private resolveType(name: string): EType | null {
    return systemType(name) ?? this.classes.get(name.toLowerCase()) ?? null;
  }

  private typeOrError(name: string, pos: Pos): EType {
    const t = this.resolveType(name);
    if (!t) {
      this.error(pos, 'UnknownType', name);
      return UNKNOWN;
    }
    return t;
  }

  compile(): CompiledProgram {
    const { ast } = this;
    this.bindClasses(ast.classes);
    for (const s of ast.subs) this.registerSub(s);
    this.autoWindow = this.detectAutoWindow();
    for (const c of ast.classes) this.compileClass(c);

    const globals = new Map<string, VarInfo>();
    const mainCtx: Ctx = { vars: globals, with: null, autoWindow: this.autoWindow, global: true };
    const main = this.sequence(ast.main, mainCtx);

    for (const info of this.subs.values()) {
      const d = info.decl;
      const vars = d.kind === 'method' ? new Map(globals) : new Map<string, VarInfo>();
      const ctx: Ctx = { vars, with: null, autoWindow: d.kind === 'method' && this.autoWindow, global: false };
      info.body = this.subBody(d, info.params, info.ret, ctx);
    }

    const rt = this.rt;
    const autoWindow = this.autoWindow;
    const globalTypes = new Map<string, EType>();
    for (const [name, v] of globals) globalTypes.set(name, v.type);
    return {
      autoWindow,
      start(host: Host): Execution {
        rt.host = host;
        rt.depth = 0;
        const frame: Frame = { locals: new Map(), globals: new Map() };
        frame.globals = frame.locals;
        if (autoWindow) frame.globals.set(WINDOW_VAR, host.createWindow());
        return { gen: main(frame), globals: frame.globals, globalTypes };
      },
    };
  }

  // ------------------------------------------------------ classes / subs

  private bindClasses(classes: ClassDecl[]): void {
    for (const c of classes) {
      const id = c.name.toLowerCase();
      if (systemType(id) || this.classes.has(id)) {
        this.error(c.pos, 'DoubleClassDef', c.name);
        continue;
      }
      const t = new EType(id, c.name, null);
      t.isUser = true;
      this.classes.set(id, t);
    }
    for (const c of classes) {
      const t = this.classes.get(c.name.toLowerCase());
      if (!t || !t.isUser) continue;
      if (c.superName) {
        const sup = this.resolveType(c.superName);
        if (!sup) this.error(c.pos, 'UnknownSuperClass', c.superName, c.name);
        else t.sup = sup;
      }
      for (const p of c.properties) {
        const pt = this.typeOrError(p.typeName, p.pos);
        for (const n of p.names) {
          if (t.userProps.has(n)) this.error(p.pos, 'DoublePropertyDef', n, c.name);
          else t.userProps.set(n, pt);
        }
      }
      for (const m of c.methods) {
        const sig = signature(m.name, m.params.length);
        if (t.methods.has(sig)) {
          this.error(m.pos, 'DoubleMethodDef', sig, c.name);
          continue;
        }
        t.methods.set(sig, {
          kind: 'user',
          name: m.name,
          params: m.params.map((p) => this.typeOrError(p.typeName, p.pos)),
          paramNames: m.params.map((p) => p.name),
          ret: m.returnType ? this.typeOrError(m.returnType, m.pos) : VOID,
          owner: t,
          impl: null,
        });
      }
    }
    // inheritance cycles and classes containing themselves
    for (const c of classes) {
      const t = this.classes.get(c.name.toLowerCase());
      if (t && this.containsItself(t, t, new Set())) {
        this.error(c.pos, 'CyclicStorage', c.name);
        t.sup = null;
        t.userProps.clear();
      }
    }
  }

  private containsItself(root: EType, t: EType, seen: Set<EType>): boolean {
    if (seen.has(t)) return false;
    seen.add(t);
    const next: EType[] = [...t.userProps.values()];
    if (t.sup) next.push(t.sup);
    for (const n of next) {
      if (n === root) return true;
      if (n.isUser && this.containsItself(root, n, seen)) return true;
    }
    return false;
  }

  private compileClass(c: ClassDecl): void {
    const t = this.classes.get(c.name.toLowerCase());
    if (!t || !t.isUser) return;
    const self: CExpr = { type: t, sync: (f) => f.locals.get(SELF_VAR) };
    for (const m of c.methods) {
      const info = t.methods.get(signature(m.name, m.params.length));
      if (!info || info.kind !== 'user' || info.impl) continue;
      const vars = new Map<string, VarInfo>([[SELF_VAR, { type: t, global: false }]]);
      const ctx: Ctx = { vars, with: self, autoWindow: false, global: false };
      info.impl = this.subBody(m, info.params, info.ret, ctx);
    }
  }

  private registerSub(d: SubDecl): void {
    const sig = signature(d.name, d.params.length);
    const params = d.params.map((p) => this.typeOrError(p.typeName, p.pos));
    const ret = d.returnType ? this.typeOrError(d.returnType, d.pos) : VOID;
    if (this.subs.has(sig)) {
      this.error(d.pos, 'DoubleMethodDefinition', d.name, d.params.length);
      return;
    }
    this.subs.set(sig, { decl: d, params, ret, body: null });
  }

  private subBody(d: SubDecl, params: EType[], ret: EType, ctx: Ctx): CStmt {
    const names = d.params.map((p) => p.name);
    names.forEach((n, i) => ctx.vars.set(n, { type: params[i], global: false }));
    if (ret !== VOID) ctx.vars.set(RESULT_VAR, { type: ret, global: false });
    const body = this.sequence(d.body, ctx);
    const rt = this.rt;
    return function* (f) {
      if (ret !== VOID) f.locals.set(RESULT_VAR, createValue(ret, rt.host!));
      yield* body(f);
    };
  }

  /** EOS creates an implicit window if figures, but no window, are declared. */
  private detectAutoWindow(): boolean {
    let hasWindow = false;
    let hasFigure = false;
    const checkType = (name: string) => {
      const t = this.resolveType(name);
      if (!t) return;
      if (t === WINDOW) hasWindow = true;
      else if (t.inherits(FIGURE)) hasFigure = true;
    };
    const visitExpr = (e: Expr | null): void => {
      if (!e) return;
      switch (e.kind) {
        case 'name':
          if (e.name === DEFAULT_WINDOW_NAME) hasFigure = true;
          break;
        case 'member':
          visitExpr(e.target);
          break;
        case 'call':
          visitExpr(e.target);
          e.args.forEach(visitExpr);
          break;
        case 'unary':
          visitExpr(e.expr);
          break;
        case 'binary':
          visitExpr(e.left);
          visitExpr(e.right);
          break;
      }
    };
    const visit = (stmts: Stmt[]): void => {
      for (const s of stmts) {
        switch (s.kind) {
          case 'decl':
            checkType(s.typeName);
            break;
          case 'expr':
            visitExpr(s.expr);
            break;
          case 'assign':
            visitExpr(s.target);
            visitExpr(s.value);
            break;
          case 'if':
            visitExpr(s.cond);
            visit(s.then);
            if (s.else) visit(s.else);
            break;
          case 'times':
            visitExpr(s.count);
            visit(s.body);
            break;
          case 'forever':
            visit(s.body);
            break;
          case 'while':
            visitExpr(s.cond);
            visit(s.body);
            break;
          case 'with':
            visitExpr(s.target);
            visit(s.body);
            break;
        }
      }
    };
    visit(this.ast.main);
    for (const s of this.ast.subs) visit(s.body);
    for (const c of this.ast.classes) {
      for (const p of c.properties) checkType(p.typeName);
      for (const m of c.methods) visit(m.body);
    }
    return !hasWindow && hasFigure;
  }

  // --------------------------------------------------------- statements

  private sequence(stmts: Stmt[], ctx: Ctx): CStmt {
    const list = stmts.map((s) => this.statement(s, ctx));
    if (list.length === 1) return list[0];
    return function* (f) {
      for (const s of list) yield* s(f);
    };
  }

  private statement(s: Stmt, ctx: Ctx): CStmt {
    const step: Step = { pos: s.pos, breakpoint: false };
    switch (s.kind) {
      case 'decl':
        return this.declaration(s, ctx, step);
      case 'expr': {
        const e = this.expr(s.expr, ctx);
        if (e.type !== VOID && e.type !== UNKNOWN) this.error(s.pos, 'StatementWithReturn', exprLabel(s.expr));
        if (e.sync) {
          const run = e.sync;
          return function* (f) {
            yield step;
            run(f);
          };
        }
        const gen = e.gen!;
        return function* (f) {
          yield step;
          yield* gen(f);
        };
      }
      case 'assign':
        return this.assignment(s, ctx, step);
      case 'if': {
        const then = this.sequence(s.then, ctx);
        const els = s.else ? this.sequence(s.else, ctx) : null;
        const cond = this.condition(s.cond, ctx);
        return function* (f) {
          yield step;
          if (yield* evalExpr(cond, f)) yield* then(f);
          else if (els) yield* els(f);
        };
      }
      case 'times': {
        const body = this.sequence(s.body, ctx);
        const count = this.expr(s.count, ctx);
        if (!isNumber(count.type)) this.error(s.count.pos, 'RepeatTimesNumber', count.type);
        return function* (f) {
          yield step;
          const n = toInt((yield* evalExpr(count, f)) as number);
          for (let i = 0; i < n; i++) {
            if (i > 0) yield step;
            yield* body(f);
          }
        };
      }
      case 'forever': {
        const body = this.sequence(s.body, ctx);
        return function* (f) {
          for (;;) {
            yield step;
            yield* body(f);
          }
        };
      }
      case 'while': {
        const body = this.sequence(s.body, ctx);
        const cond = this.condition(s.cond, ctx);
        const negate = s.negate;
        if (s.pre) {
          return function* (f) {
            for (;;) {
              yield step;
              if ((yield* evalExpr(cond, f)) === negate) break;
              yield* body(f);
            }
          };
        }
        const endStep: Step = { pos: s.endPos, breakpoint: false };
        return function* (f) {
          yield step;
          do {
            yield* body(f);
            yield endStep;
          } while ((yield* evalExpr(cond, f)) !== negate);
        };
      }
      case 'with': {
        const target = this.expr(s.target, ctx);
        const body = this.sequence(s.body, { ...ctx, with: target });
        return body;
      }
      case 'breakpoint': {
        const brk: Step = { pos: s.pos, breakpoint: true };
        return function* () {
          yield brk;
        };
      }
      case 'stop':
        return function* () {
          yield step;
          throw new StopSignal();
        };
    }
  }

  private condition(e: Expr, ctx: Ctx): CExpr {
    const c = this.expr(e, ctx);
    if (!isBoolean(c.type)) this.error(e.pos, 'ConditionType', c.type);
    return c;
  }

  private declaration(s: Extract<Stmt, { kind: 'decl' }>, ctx: Ctx, step: Step): CStmt {
    const type = this.typeOrError(s.typeName, s.pos);
    for (const name of s.names) {
      if (ctx.vars.has(name)) this.error(s.pos, 'DoubleVariableDefinition', name);
      else ctx.vars.set(name, { type, global: ctx.global });
    }
    const names = s.names;
    const rt = this.rt;
    const addToWindow = ctx.autoWindow && type.inherits(FIGURE) && !type.isAbstract;
    return function* (f) {
      yield step;
      const host = rt.host!;
      for (const name of names) {
        const v = createValue(type, host);
        f.locals.set(name, v);
        if (addToWindow) {
          const win = f.globals.get(WINDOW_VAR) as { addFigure(x: unknown): void } | undefined;
          const fig = unwrap(v);
          if (win && fig) win.addFigure(fig);
        }
      }
    };
  }

  private assignment(s: Extract<Stmt, { kind: 'assign' }>, ctx: Ctx, step: Step): CStmt {
    const value = this.expr(s.value, ctx);
    let store: ((f: Frame, v: unknown) => void) | null = null;
    let storeGen: ((f: Frame, v: unknown) => Gen<void>) | null = null;
    let leftType: EType = UNKNOWN;

    const assignVar = (name: string, info: VarInfo) => {
      leftType = info.type;
      const t = info.type;
      const src = value.type;
      store = info.global
        ? (f, v) => void f.globals.set(name, castTo(t, src, v))
        : (f, v) => void f.locals.set(name, castTo(t, src, v));
    };
    const assignMember = (target: CExpr, name: string, pos: Pos) => {
      const w = this.writeMember(target, name, value.type, pos);
      leftType = w.type;
      storeGen = w.store;
    };

    if (s.isResult) {
      const info = ctx.vars.get(RESULT_VAR);
      if (info) assignVar(RESULT_VAR, info);
      else this.error(s.pos, 'UnknownVariable', 'ergebnis');
    } else if (s.target === null) {
      const info = ctx.vars.get(s.name);
      if (info) assignVar(s.name, info);
      else if (ctx.with) assignMember(ctx.with, s.name, s.pos);
      else this.error(s.pos, 'UnknownVariable', s.name);
    } else {
      assignMember(this.expr(s.target, ctx), s.name, s.pos);
    }
    if (!checkType(leftType, value.type)) this.error(s.pos, 'InvalidTypeCast', value.type, leftType);

    const st = store as ((f: Frame, v: unknown) => void) | null;
    const sg = storeGen as ((f: Frame, v: unknown) => Gen<void>) | null;
    if (st && value.sync) {
      const get = value.sync;
      return function* (f) {
        yield step;
        st(f, get(f));
      };
    }
    return function* (f) {
      yield step;
      const v = yield* evalExpr(value, f);
      if (st) st(f, v);
      else if (sg) yield* sg(f, v);
    };
  }

  /** Property assignment: user property or system setter. */
  private writeMember(
    target: CExpr,
    name: string,
    srcType: EType,
    pos: Pos,
  ): { type: EType; store: ((f: Frame, v: unknown) => Gen<void>) | null } {
    const t = target.type;
    if (t === UNKNOWN) return { type: UNKNOWN, store: null };
    const up = t.isUser ? t.getUserProp(name) : null;
    if (up) {
      const key = `${up.owner.id}.${name}`;
      const pt = up.type;
      return {
        type: pt,
        store: function* (f, v) {
          const obj = yield* evalExpr(target, f);
          if (!(obj instanceof UObject)) throw runtimeError(msg('AccessNull'));
          obj.props.set(key, castTo(pt, srcType, v));
        },
      };
    }
    const setter = t.getAssign(name);
    if (!setter) {
      this.error(pos, 'UnknownMember', `${t}.${name}`);
      return { type: UNKNOWN, store: null };
    }
    return {
      type: setter.params[0],
      store: function* (f, v) {
        const obj = yield* evalExpr(target, f);
        invokeSystem(setter, obj, [v], [srcType]);
      },
    };
  }

  // -------------------------------------------------------- expressions

  private expr(e: Expr, ctx: Ctx): CExpr {
    switch (e.kind) {
      case 'number': {
        const v = e.value;
        return { type: e.isInt ? INTEGER : REAL, sync: () => v };
      }
      case 'string': {
        const v = e.value;
        return { type: STRING, sync: () => v };
      }
      case 'bool': {
        const v = e.value;
        return { type: BOOLEAN, sync: () => v };
      }
      case 'const': {
        switch (e.ctype) {
          case 'color': {
            const c = NAMED_COLORS[e.value];
            return { type: COLOR, sync: () => c };
          }
          case 'linestyle':
            return { type: LINESTYLE, sync: () => e.value };
          case 'fillstyle':
            return { type: FILLSTYLE, sync: () => e.value };
          case 'alignment':
            return { type: ALIGNMENT, sync: () => e.value };
        }
        break;
      }
      case 'rgb': {
        const c = Color.fromHex(e.hex);
        return { type: COLOR, sync: () => c };
      }
      case 'name':
        return this.nameExpr(e.name, e.pos, ctx);
      case 'self': {
        const info = ctx.vars.get(SELF_VAR);
        if (!info) {
          this.error(e.pos, 'UnknownVariable', 'selbst');
          return VOID_EXPR;
        }
        return { type: info.type, sync: (f) => f.locals.get(SELF_VAR) };
      }
      case 'result': {
        const info = ctx.vars.get(RESULT_VAR);
        if (!info) {
          this.error(e.pos, 'UnknownVariable', 'ergebnis');
          return VOID_EXPR;
        }
        return { type: info.type, sync: (f) => f.locals.get(RESULT_VAR) };
      }
      case 'member':
        return this.readMember(this.expr(e.target, ctx), e.name, e.pos);
      case 'call':
        return this.call(e, ctx);
      case 'unary': {
        const a = this.expr(e.expr, ctx);
        if (e.op === '-') {
          if (!isNumber(a.type)) this.error(e.pos, 'InvalidNumber', a.type);
          return a.type === INTEGER ? lift1(INTEGER, a, (x) => -(x as number) | 0) : lift1(a.type, a, (x) => -(x as number));
        }
        if (!isBoolean(a.type)) this.error(e.pos, 'InvalidBoolean', a.type);
        return lift1(BOOLEAN, a, (x) => !x);
      }
      case 'binary':
        return this.binary(e, ctx);
    }
    return VOID_EXPR;
  }

  private nameExpr(name: string, pos: Pos, ctx: Ctx): CExpr {
    const info = ctx.vars.get(name);
    if (info) {
      return info.global ? { type: info.type, sync: (f) => f.globals.get(name) } : { type: info.type, sync: (f) => f.locals.get(name) };
    }
    if (ctx.with) return this.readMember(ctx.with, name, pos);
    if (name === DEFAULT_WINDOW_NAME && this.autoWindow) return { type: WINDOW, sync: (f) => f.globals.get(WINDOW_VAR) };
    this.error(pos, 'UnknownVariable', name);
    return VOID_EXPR;
  }

  private readMember(target: CExpr, name: string, pos: Pos): CExpr {
    const t = target.type;
    if (t === UNKNOWN) return VOID_EXPR;
    const up = t.isUser ? t.getUserProp(name) : null;
    if (up) {
      const key = `${up.owner.id}.${name}`;
      return lift1(up.type, target, (obj) => {
        if (!(obj instanceof UObject)) throw runtimeError(msg('AccessNull'));
        return obj.props.get(key);
      });
    }
    const getter = t.getRead(name);
    if (!getter) {
      this.error(pos, 'UnknownMember', `${t}.${name}`);
      return VOID_EXPR;
    }
    return lift1(getter.ret, target, (obj) => invokeSystem(getter, obj, [], []));
  }

  private call(e: Extract<Expr, { kind: 'call' }>, ctx: Ctx): CExpr {
    const args = e.args.map((a) => this.expr(a, ctx));
    const argTypes = args.map((a) => a.type);
    const n = args.length;
    if (e.target === null) {
      const fn = systemFunction(e.name, n);
      if (fn) {
        if (!fn.params.every((p, i) => checkType(p, argTypes[i]))) {
          this.error(e.pos, 'FunctionType', describeMethod(e.name, fn.params, fn.ret), describeArgs(argTypes));
        }
        const params = fn.params;
        const impl = fn.fn as (...a: unknown[]) => unknown;
        return liftN(fn.ret, args, (vals) => {
          try {
            return impl(...vals.map((v, i) => castTo(params[i], argTypes[i], v)));
          } catch (err) {
            if (err instanceof EosLibError) throw runtimeError(err.message);
            throw err;
          }
        });
      }
      const sub = this.subs.get(signature(e.name, n));
      if (sub) {
        if (!sub.params.every((p, i) => checkType(p, argTypes[i]))) {
          this.error(e.pos, 'FunctionType', describeMethod(e.name, sub.params, sub.ret), describeArgs(argTypes));
        }
        return this.callSub(sub, args);
      }
      if (!ctx.with) {
        this.error(e.pos, 'ProcedureNotFound', e.name);
        return VOID_EXPR;
      }
      return this.callMethod(ctx.with, e.name, args, e.pos);
    }
    return this.callMethod(this.expr(e.target, ctx), e.name, args, e.pos);
  }

  private callSub(sub: SubInfo, args: CExpr[]): CExpr {
    const rt = this.rt;
    const names = sub.decl.params.map((p) => p.name);
    const params = sub.params;
    const argTypes = args.map((a) => a.type);
    const global = sub.decl.kind === 'method';
    const ret = sub.ret;
    return {
      type: ret,
      gen: function* (f) {
        const vals = yield* evalAll(args, f);
        const locals = new Map<string, unknown>();
        const nf: Frame = { locals, globals: global ? f.globals : locals };
        names.forEach((name, i) => locals.set(name, castTo(params[i], argTypes[i], vals[i])));
        if (++rt.depth > MAX_DEPTH) throw runtimeError('Zu viele verschachtelte Aufrufe (Endlosrekursion?).');
        try {
          yield* sub.body!(nf);
        } finally {
          rt.depth--;
        }
        return ret !== VOID ? locals.get(RESULT_VAR) : undefined;
      },
    };
  }

  private callMethod(target: CExpr, name: string, args: CExpr[], pos: Pos): CExpr {
    const t = target.type;
    const argTypes = args.map((a) => a.type);
    if (t === UNKNOWN) return VOID_EXPR;
    const m = t.getMethod(name, args.length);
    if (!m) {
      this.error(pos, 'UnknownInvoke', name, args.length, t);
      return VOID_EXPR;
    }
    if (!m.params.every((p, i) => checkType(p, argTypes[i]))) {
      this.error(pos, 'ParameterType', describeMethod(name, m.params, m.ret), describeArgs(argTypes));
    }
    if (m.kind === 'system') {
      return liftN(m.ret, [target, ...args], (vals) => invokeSystem(m, vals[0], vals.slice(1), argTypes));
    }
    const rt = this.rt;
    const sig = signature(name, args.length);
    const all = [target, ...args];
    return {
      type: m.ret,
      gen: function* (f) {
        const [obj, ...vals] = yield* evalAll(all, f);
        if (!(obj instanceof UObject)) throw runtimeError(msg('AccessNull'));
        const um = findUserMethod(obj.cls, sig) ?? m;
        const locals = new Map<string, unknown>([[SELF_VAR, obj]]);
        const nf: Frame = { locals, globals: locals };
        um.params.forEach((p, i) => locals.set(um.paramNames[i], castTo(p, argTypes[i], vals[i])));
        if (++rt.depth > MAX_DEPTH) throw runtimeError('Zu viele verschachtelte Aufrufe (Endlosrekursion?).');
        try {
          yield* (um.impl as CStmt)(nf);
        } finally {
          rt.depth--;
        }
        return um.ret !== VOID ? locals.get(RESULT_VAR) : undefined;
      },
    };
  }

  private binary(e: Extract<Expr, { kind: 'binary' }>, ctx: Ctx): CExpr {
    const a = this.expr(e.left, ctx);
    const b = this.expr(e.right, ctx);
    const ta = a.type;
    const tb = b.type;
    const num = isNumber(ta) && isNumber(tb);
    const int = ta === INTEGER && tb === INTEGER;
    switch (e.op) {
      case 'oder':
      case 'und':
        if (!isBoolean(ta) || !isBoolean(tb)) this.error(e.pos, 'BooleanType', ta, `${ta} und ${tb}`);
        return e.op === 'und' ? lift2(BOOLEAN, a, b, (x, y) => !!x && !!y) : lift2(BOOLEAN, a, b, (x, y) => !!x || !!y);
      case '=':
        return lift2(BOOLEAN, a, b, eosEquals);
      case '<>':
        return lift2(BOOLEAN, a, b, (x, y) => !eosEquals(x, y));
      case '<':
      case '>':
      case '<=':
      case '>=': {
        if (!num) this.error(e.pos, 'CompareType', ta, tb);
        const op = e.op;
        return lift2(BOOLEAN, a, b, (x, y) => compare(op, x as number, y as number));
      }
      case '+':
        if (!num) return lift2(STRING, a, b, (x, y) => toEosString(x, ta) + toEosString(y, tb));
        return int ? lift2(INTEGER, a, b, (x, y) => ((x as number) + (y as number)) | 0) : lift2(REAL, a, b, (x, y) => (x as number) + (y as number));
      case '-':
      case '*':
      case '/':
      case '^': {
        if (!num) {
          this.error(e.pos, 'NumberType', ta, tb);
          return VOID_EXPR;
        }
        const type = mergeNumbers(ta, tb);
        return lift2(type, a, b, arithmetic(e.op, int));
      }
    }
  }
}

function compare(op: '<' | '>' | '<=' | '>=', x: number, y: number): boolean {
  switch (op) {
    case '<':
      return x < y;
    case '>':
      return x > y;
    case '<=':
      return x <= y;
    case '>=':
      return x >= y;
  }
}

function arithmetic(op: '-' | '*' | '/' | '^', int: boolean): (x: unknown, y: unknown) => unknown {
  if (int) {
    switch (op) {
      case '-':
        return (x, y) => ((x as number) - (y as number)) | 0;
      case '*':
        return (x, y) => Math.imul(x as number, y as number);
      case '/':
        return (x, y) => {
          if (y === 0) throw runtimeError('Division durch 0.');
          return ((x as number) / (y as number)) | 0;
        };
      case '^':
        return (x, y) => {
          let p = 1;
          for (let i = y as number; i-- > 0; ) p = Math.imul(p, x as number);
          return p;
        };
    }
  }
  switch (op) {
    case '-':
      return (x, y) => (x as number) - (y as number);
    case '*':
      return (x, y) => (x as number) * (y as number);
    case '/':
      return (x, y) => (x as number) / (y as number);
    case '^':
      return (x, y) => Math.pow(x as number, y as number);
  }
}

function eosEquals(x: unknown, y: unknown): boolean {
  if (typeof x === 'number' && typeof y === 'number') return x === y;
  if (x instanceof Color) return x.equals(y);
  return x === y;
}

function exprLabel(e: Expr): string {
  switch (e.kind) {
    case 'call':
      return `${e.target ? `${exprLabel(e.target)}.` : ''}${e.name}(…)`;
    case 'member':
      return `${exprLabel(e.target)}.${e.name}`;
    case 'name':
      return e.name;
    default:
      return 'Ausdruck';
  }
}

// ------------------------------------------------------------------ API

function mergeImports(ast: ProgramAst, options: CompileOptions, errors: EosError[], seen = new Set<string>()): ProgramAst {
  if (ast.imports.length === 0) return ast;
  const merged: ProgramAst = { main: [], subs: [...ast.subs], classes: [...ast.classes], imports: [] };
  for (const imp of ast.imports) {
    for (const file of imp.files) {
      const key = file.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const src = options.resolveImport?.(file) ?? null;
      if (src === null) {
        errors.push(new EosError(`Die Datei „${file}“ kann nicht eingefügt werden, sie ist nicht vorhanden.`, imp.pos, 'compile'));
        continue;
      }
      try {
        const sub = mergeImports(parse(src), options, errors, seen);
        // all nodes of the imported program are reported at the "einfügen" position
        const relocate = <T>(x: T): T => JSON.parse(JSON.stringify(x), (k, v) => (k === 'pos' || k === 'endPos' || k === 'elsePos') && v ? imp.pos : v);
        merged.main.push(...relocate(sub.main));
        merged.subs.push(...relocate(sub.subs));
        merged.classes.push(...relocate(sub.classes));
      } catch (e) {
        if (e instanceof EosError) errors.push(new EosError(`${file}: ${e.message}`, imp.pos, 'compile'));
        else throw e;
      }
    }
  }
  merged.main.push(...ast.main);
  return merged;
}

export function compile(source: string, options: CompileOptions = {}): CompileResult {
  let ast: ProgramAst;
  try {
    ast = parse(source);
  } catch (e) {
    if (e instanceof EosError) return { errors: [e], program: null, ast: null };
    throw e;
  }
  const errors: EosError[] = [];
  const full = mergeImports(ast, options, errors);
  const compiler = new Compiler(full);
  const program = compiler.compile();
  errors.push(...compiler.errors);
  errors.sort((a, b) => (a.pos?.start ?? 0) - (b.pos?.start ?? 0));
  return { errors, program: errors.length === 0 ? program : null, ast };
}
