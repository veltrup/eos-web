// Type system of EOS: system classes, their methods and properties (read from
// the original German mapping files) and the system functions.
import mapAssign from '../data/lang/map_assign_de.txt?raw';
import mapClass from '../data/lang/map_class_de.txt?raw';
import mapFunction from '../data/lang/map_function_de.txt?raw';
import mapMethod from '../data/lang/map_method_de.txt?raw';
import mapRead from '../data/lang/map_read_de.txt?raw';
import {
  Circle,
  Ellipse,
  EosLibError,
  EosWindow,
  Figure,
  Graphic,
  Group,
  Line,
  Plotter,
  Rectangle,
  Square,
  TextField,
  Triangle,
} from './figures';
import { Color, NAMED_COLORS } from './values';

/** Services the runtime needs from its environment (the stage). */
export interface Host {
  createWindow(): EosWindow;
}

export interface SystemMethod {
  kind: 'system';
  /** German name as written in programs (lower case). */
  name: string;
  javaName: string;
  params: EType[];
  ret: EType;
}

/** A method of a user defined class; its body is attached by the compiler. */
export interface UserMethod {
  kind: 'user';
  name: string;
  params: EType[];
  paramNames: string[];
  ret: EType;
  owner: EType;
  /** Compiled body, set by the compiler. */
  impl: unknown;
}

export type MethodInfo = SystemMethod | UserMethod;

export const signature = (name: string, args: number) => `${name}(${args})`;

export class EType {
  sup: EType | null = null;
  readonly methods = new Map<string, MethodInfo>();
  readonly reads = new Map<string, SystemMethod>();
  readonly assigns = new Map<string, SystemMethod>();
  /** User classes only: properties declared in this class. */
  readonly userProps = new Map<string, EType>();
  isUser = false;
  defined = true;

  constructor(
    readonly id: string,
    public name: string,
    readonly factory: ((host: Host) => unknown) | null,
  ) {}

  get isAbstract(): boolean {
    return !this.isUser && this.factory === null;
  }

  inherits(b: EType): boolean {
    for (let t: EType | null = this; t; t = t.sup) if (t === b) return true;
    return false;
  }

  getMethod(name: string, args: number): MethodInfo | null {
    const key = signature(name, args);
    for (let t: EType | null = this; t; t = t.sup) {
      const m = t.methods.get(key);
      if (m) return m;
    }
    return null;
  }

  getUserProp(name: string): { owner: EType; type: EType } | null {
    for (let t: EType | null = this; t; t = t.sup) {
      const p = t.userProps.get(name);
      if (p) return { owner: t, type: p };
    }
    return null;
  }

  getRead(name: string): SystemMethod | null {
    for (let t: EType | null = this; t; t = t.sup) {
      const m = t.reads.get(name);
      if (m) return m;
    }
    return null;
  }

  getAssign(name: string): SystemMethod | null {
    for (let t: EType | null = this; t; t = t.sup) {
      const m = t.assigns.get(name);
      if (m) return m;
    }
    return null;
  }

  /** First system class in the inheritance chain (the "java object" of user objects). */
  systemBase(): EType | null {
    for (let t: EType | null = this; t; t = t.sup) if (!t.isUser) return t;
    return null;
  }

  toString(): string {
    return this.name;
  }
}

/** Instance of a user defined class. */
export class UObject {
  constructor(
    readonly cls: EType,
    readonly props: Map<string, unknown>,
    readonly base: unknown,
  ) {}
}

// ------------------------------------------------------------------ registry

const DESCRIPTIONS: Record<string, string> = {
  alignment: 'Ausrichtung',
  boolean: 'Boolean',
  color: 'Farbe',
  real: 'Real',
  fillstyle: 'Füllart',
  integer: 'Integer',
  grafic: 'Grafik',
  linestyle: 'Randart/Linienart',
  linefigure: 'Strichfigur',
  window: 'Fenster',
  triangle: 'Dreieck',
  textfield: 'Textfeld',
  square: 'Quadrat',
  rectangle: 'Rechteck',
  string: 'Zeichenkette',
  plotter: 'Turtle',
  line: 'Linie',
  group: 'Gruppe',
  filledfigure: 'GefüllteFigur',
  figure: 'Figur',
  ellipse: 'Ellipse',
  circle: 'Kreis',
};

const SUPER: Record<string, string | null> = {
  alignment: 'string',
  boolean: 'string',
  color: 'string',
  real: 'string',
  fillstyle: 'string',
  integer: 'real',
  linestyle: 'string',
  linefigure: 'figure',
  window: 'string',
  triangle: 'filledfigure',
  textfield: 'rectangle',
  square: 'filledfigure',
  rectangle: 'filledfigure',
  grafic: 'rectangle',
  string: null,
  plotter: 'figure',
  line: 'linefigure',
  group: 'figure',
  filledfigure: 'linefigure',
  figure: 'string',
  ellipse: 'filledfigure',
  circle: 'filledfigure',
};

const FACTORIES: Record<string, ((host: Host) => unknown) | null> = {
  alignment: () => 'zentriert',
  boolean: () => false,
  color: () => NAMED_COLORS.schwarz,
  real: () => 0,
  fillstyle: () => 'ausgemalt',
  integer: () => 0,
  grafic: () => new Graphic(),
  linestyle: () => 'durchgezogen',
  linefigure: null,
  window: (host) => host.createWindow(),
  triangle: () => new Triangle(),
  textfield: () => new TextField(),
  square: () => new Square(),
  rectangle: () => new Rectangle(),
  string: () => '',
  plotter: () => new Plotter(),
  line: () => new Line(),
  group: () => new Group(),
  filledfigure: null,
  figure: null,
  ellipse: () => new Ellipse(),
  circle: () => new Circle(),
};

const byId = new Map<string, EType>();
const byName = new Map<string, EType>();

export const VOID = new EType('#', 'nichts', null);
export const UNKNOWN = new EType('?', 'unbekannt', null);

for (const id of Object.keys(DESCRIPTIONS)) byId.set(id, new EType(id, DESCRIPTIONS[id], FACTORIES[id] ?? null));
for (const [id, sup] of Object.entries(SUPER)) byId.get(id)!.sup = sup ? byId.get(sup)! : null;

const T = (id: string) => byId.get(id)!;
export const INTEGER = T('integer');
export const REAL = T('real');
export const BOOLEAN = T('boolean');
export const STRING = T('string');
export const COLOR = T('color');
export const LINESTYLE = T('linestyle');
export const FILLSTYLE = T('fillstyle');
export const ALIGNMENT = T('alignment');
export const WINDOW = T('window');
export const FIGURE = T('figure');

function* entries(text: string): Generator<[string, string]> {
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    yield [line.slice(0, eq).trim().normalize('NFC').toLowerCase(), line.slice(eq + 1).trim()];
  }
}

for (const [id, names] of entries(mapClass)) {
  for (const n of names.split(',')) byName.set(n.trim().toLowerCase(), T(id));
}

function systemMethod(name: string, value: string, args: number): SystemMethod {
  const parts = value.split(',').map((s) => s.trim());
  const params = parts.slice(1, 1 + args).map(T);
  const ret = parts.length > 1 + args ? T(parts[1 + args]) : VOID;
  return { kind: 'system', name, javaName: parts[0], params, ret };
}

for (const [key, value] of entries(mapMethod)) {
  const m = /^(\w+)\.(.+)\((\d+)\)$/u.exec(key);
  if (!m) continue;
  const args = Number(m[3]);
  T(m[1]).methods.set(signature(m[2], args), systemMethod(m[2], value, args));
}
for (const [key, value] of entries(mapAssign)) {
  const [cls, prop] = key.split('.');
  T(cls).assigns.set(prop, systemMethod(prop, value, 1));
}
for (const [key, value] of entries(mapRead)) {
  const [cls, prop] = key.split('.');
  T(cls).reads.set(prop, systemMethod(prop, value, 0));
}

/** Looks up a system class by its German name (case-insensitive). */
export function systemType(name: string): EType | null {
  return byName.get(name.toLowerCase()) ?? null;
}

/** German names of all system classes, for the class overview and autocomplete. */
export function systemTypeNames(): string[] {
  return [...byName.keys()];
}

export function allSystemTypes(): EType[] {
  return [...byId.values()];
}

// ---------------------------------------------------------- type relations

/** Can a value of type `right` be stored into `left`? (Type.checkType) */
export function checkType(left: EType, right: EType): boolean {
  if (left === UNKNOWN || right === UNKNOWN) return true; // avoid follow-up errors
  for (let r: EType | null = right; r; r = r.sup) {
    if (r === left) return true;
    if ((left === INTEGER && r === REAL) || (left === REAL && r === INTEGER)) return true;
  }
  return false;
}

/** Result type of arithmetic on two numbers. */
export function mergeNumbers(a: EType, b: EType): EType {
  return a === INTEGER && b === INTEGER ? INTEGER : REAL;
}

export const isNumber = (t: EType) => t === INTEGER || t === REAL || t === UNKNOWN;
export const isBoolean = (t: EType) => t === BOOLEAN || t === UNKNOWN;

// ------------------------------------------------------------ conversions

/** java.lang.Double#toString */
export function formatReal(d: number): string {
  if (Number.isNaN(d)) return 'NaN';
  if (!Number.isFinite(d)) return d > 0 ? 'Infinity' : '-Infinity';
  const a = Math.abs(d);
  if (a === 0) return Object.is(d, -0) ? '-0.0' : '0.0';
  if (a >= 1e-3 && a < 1e7) return Number.isInteger(d) ? `${d}.0` : String(d);
  const [mant, exp] = d.toExponential().split('e');
  return `${mant.includes('.') ? mant : `${mant}.0`}E${exp.startsWith('+') ? exp.slice(1) : exp}`;
}

/** Java (int) cast of a double: truncation with saturation. */
export function toInt(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v >= 2147483647) return 2147483647;
  if (v <= -2147483648) return -2147483648;
  return Math.trunc(v) | 0;
}

/** Name of the EOS class of a runtime value. */
export function typeOfValue(v: unknown): string {
  if (v instanceof UObject) return v.cls.name;
  if (v instanceof Plotter) return 'Turtle';
  if (v instanceof Group) return 'Gruppe';
  if (v instanceof TextField) return 'Textfeld';
  if (v instanceof Graphic) return 'Grafik';
  if (v instanceof Rectangle) return 'Rechteck';
  if (v instanceof Square) return 'Quadrat';
  if (v instanceof Circle) return 'Kreis';
  if (v instanceof Ellipse) return 'Ellipse';
  if (v instanceof Triangle) return 'Dreieck';
  if (v instanceof Line) return 'Linie';
  if (v instanceof Figure) return 'Figur';
  if (v instanceof EosWindow) return 'Fenster';
  if (v instanceof Color) return 'Farbe';
  return typeof v;
}

/** Text representation of a value with static type `type` (used by "+" and string variables). */
export function toEosString(v: unknown, type: EType): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return type === INTEGER ? String(v) : formatReal(v);
  if (typeof v === 'boolean') return v ? 'wahr' : 'falsch';
  if (typeof v === 'string') return v;
  if (v instanceof Color) return v.toString();
  return typeOfValue(v);
}

/** Variable.set / MJavaClass.checkAndCast: converts a value for storage in a variable of type `target`. */
export function castTo(target: EType, source: EType, v: unknown): unknown {
  if (target === INTEGER) return typeof v === 'number' ? toInt(v) : v;
  if (target === STRING) return typeof v === 'string' ? v : toEosString(v, source);
  if (v instanceof UObject && !target.isUser) return v.base;
  return v;
}

/** Initial value of a freshly declared variable (Machine.createInitVariable). */
export function createValue(type: EType, host: Host): unknown {
  if (type.isUser) {
    const props = new Map<string, unknown>();
    const chain: EType[] = [];
    for (let t: EType | null = type; t && t.isUser; t = t.sup) chain.unshift(t);
    for (const t of chain) for (const [name, pt] of t.userProps) props.set(`${t.id}.${name}`, createValue(pt, host));
    const base = type.systemBase();
    return new UObject(type, props, base?.factory ? base.factory(host) : null);
  }
  return type.factory ? type.factory(host) : null;
}

/** Unwraps user objects to their system object (for calls of system methods). */
export function unwrap(v: unknown): unknown {
  return v instanceof UObject ? v.base : v;
}

// -------------------------------------------------------- system functions

export interface SystemFunction {
  name: string;
  params: EType[];
  ret: EType;
  fn: (...args: never[]) => unknown;
}

const deg = Math.PI / 180;
const clamp = (v: number) => Math.max(0, Math.min(255, v));

const FUNCTIONS: Partial<Record<string, (...args: never[]) => unknown>> = {
  round: (z: number) => toInt(Math.round(z)),
  floor: (z: number) => toInt(Math.floor(z)),
  random: (von: number, bis: number) => {
    const bound = bis - von + 1;
    if (bound <= 0) throw new EosLibError('Bei zufall(von, bis) muss von kleiner oder gleich bis sein.');
    return von + Math.floor(Math.random() * bound);
  },
  abs: (z: number) => Math.abs(z),
  sqrt: (z: number) => Math.sqrt(z),
  sin: (a: number) => Math.sin(a * deg),
  cos: (a: number) => Math.cos(a * deg),
  tan: (a: number) => Math.tan(a * deg),
  arctan: (m: number) => Math.atan(m) / deg,
  arcsin: (m: number) => Math.asin(m) / deg,
  arccos: (m: number) => Math.acos(m) / deg,
  phi: (x: number, y: number) => {
    const phi = Math.atan(y / x) / deg;
    return x < 0 ? phi + 180 : phi;
  },
  r: (x: number, y: number) => Math.sqrt(x * x + y * y),
  colorFromRGBI: (r: number, g: number, b: number) => new Color(clamp(r), clamp(g), clamp(b)),
};

const functions = new Map<string, SystemFunction>();
for (const [key, value] of entries(mapFunction)) {
  const m = /^(\w+)\((\d+)\)$/u.exec(key);
  if (!m) continue;
  const args = Number(m[2]);
  const sm = systemMethod(m[1], value, args);
  const fn = FUNCTIONS[sm.javaName];
  if (fn) functions.set(signature(m[1], args), { name: m[1], params: sm.params, ret: sm.ret, fn });
}

export function systemFunction(name: string, args: number): SystemFunction | null {
  return functions.get(signature(name, args)) ?? null;
}

export function systemFunctionList(): SystemFunction[] {
  return [...functions.values()];
}
