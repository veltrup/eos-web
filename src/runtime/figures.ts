// Figure library, ported from de.lathanda.eos.geo (EosLib).
// Method names intentionally match the Java originals, because the language
// mapping files (map_method_de.txt etc.) refer to them.
import { type BalancePoint, Transform, Vec } from './geometry';
import type { ImageScaling, Picture } from './picture';
import { type Alignment, Color, FillDescriptor, type FillStyle, LineDescriptor, type LineStyle, NAMED_COLORS } from './values';

// ------------------------------------------------------------------ change tracking

let revision = 0;

/** Incremented on every visible change; the stage redraws when it changes. */
export function getRevision(): number {
  return revision;
}

export function markDirty(): void {
  revision++;
}

export class EosLibError extends Error {}

type P = { x: number; y: number };

export interface FigureGroup {
  addFigure(figure: Figure): void;
  removeFigure(figure: Figure): void;
  getGroup(): Group | null;
  getParentGroup(): FigureGroup | null;
}

// --------------------------------------------------------------------- Figure

export abstract class Figure {
  visible = true;
  group: FigureGroup | null = null;
  transform: Transform = Transform.ID;

  draw(p: Picture): void {
    if (!this.visible) return;
    p.push();
    this.beforeDrawing(p);
    p.applyTransform(this.transform);
    this.drawObject(p);
    p.pop();
  }

  protected beforeDrawing(_p: Picture): void {}

  protected abstract drawObject(p: Picture): void;

  abstract scaleInternal(factor: number): void;

  abstract getBalancePoint(): BalancePoint;

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.fireDataChanged();
  }

  getVisible(): boolean {
    return this.visible;
  }

  /** Shallow clone; subclasses deep-copy their mutable state. */
  copy(): Figure {
    const c = Object.create(Object.getPrototypeOf(this)) as Figure;
    Object.assign(c, this);
    return c;
  }

  replaceGroup(group: FigureGroup): void {
    if (this.group !== null) this.group.removeFigure(this);
    this.group = group;
  }

  fireDataChanged(): void {
    markDirty();
  }

  fireLayoutChanged(): void {
    const g = this.group?.getGroup();
    if (g) g.fireLayoutChanged();
    markDirty();
  }

  moveToInternal(x: number, y: number): void {
    this.transform = this.transform.setTranslation(x, y);
  }

  moveInternal(dx: number, dy: number): void {
    this.transform = this.transform.translate(dx, dy);
  }

  resetTransformation(): void {
    this.transform = Transform.ID;
  }

  move(dx: number, dy: number): void {
    this.transform = this.transform.translate(dx, dy);
    this.fireLayoutChanged();
  }

  moveTo(x: number, y: number): void {
    this.transform = this.transform.setTranslation(x, y);
    this.fireLayoutChanged();
  }

  getX(): number {
    return this.transform.dx;
  }

  setX(x: number): void {
    this.transform = this.transform.setDx(x);
    this.fireLayoutChanged();
  }

  getY(): number {
    return this.transform.dy;
  }

  setY(y: number): void {
    this.transform = this.transform.setDy(y);
    this.fireLayoutChanged();
  }

  rotate(angle: number): void {
    this.transform = this.transform.rotate((angle / 180) * Math.PI);
    this.fireDataChanged();
  }

  setRotation(angle: number): void {
    this.transform = this.transform.setAngle((angle / 180) * Math.PI);
    this.fireDataChanged();
  }

  getRotation(): number {
    return (this.transform.angle / Math.PI) * 180;
  }

  rotateAround(x: number, y: number, angle: number): void {
    this.transform = this.transform.rotateAround(x, y, (angle / 180) * Math.PI);
    this.fireLayoutChanged();
  }

  scaleAt(x: number, y: number, factor: number): void {
    this.transform = this.transform.scalePositionAt(x, y, factor);
    this.scaleInternal(factor);
    this.fireLayoutChanged();
  }

  scale(factor: number): void {
    this.scaleInternal(factor);
    this.fireLayoutChanged();
  }

  getAbsolutePosition(p: Vec = Vec.ZERO): Vec {
    const g = this.group?.getGroup();
    const local = this.transform.transformPoint(p.x, p.y);
    return g ? g.getAbsolutePosition(local) : local;
  }

  getRelativePosition(absolute: Vec): Vec {
    const g = this.group?.getGroup();
    if (!g) return absolute;
    const p = g.getRelativePosition(absolute);
    return g.transform.transformBackPoint(p.x, p.y);
  }

  /** Converts the (absolute) transform into one relative to the given group. */
  changeTransformation(relativeTo: Figure): void {
    const parent = relativeTo.group?.getGroup();
    if (parent) this.changeTransformation(parent);
    this.transform = relativeTo.transform.transformBack(this.transform);
  }

  /** Converts a group-relative transform back into an absolute one. */
  restoreTransformation(relativeTo: Group): void {
    let parent: Group | null = relativeTo;
    while (parent !== null) {
      this.transform = parent.transform.transform(this.transform);
      parent = parent.getParentGroup()?.getGroup() ?? null;
    }
  }

  /** Attributes shown in the variable inspector. */
  describe(): [string, unknown][] {
    return [
      ['x', this.getX()],
      ['y', this.getY()],
      ['winkel', normalizeAngle(this.getRotation())],
      ['sichtbar', this.visible],
    ];
  }
}

function normalizeAngle(a: number): number {
  const r = Math.round(a) % 360;
  return r < 0 ? r + 360 : r;
}

// ------------------------------------------------------- LineFigure / Filled

export abstract class LineFigure extends Figure {
  line = new LineDescriptor();

  override copy(): Figure {
    const c = super.copy() as LineFigure;
    c.line = this.line.copy();
    return c;
  }

  protected override beforeDrawing(p: Picture): void {
    p.setLine(this.line);
  }

  setLineColor(color: Color): void {
    this.line.color = color;
    this.fireDataChanged();
  }

  getLineColor(): Color {
    return this.line.color;
  }

  setLineStyle(style: LineStyle): void {
    this.line.style = style;
    this.fireDataChanged();
  }

  getLineStyle(): LineStyle {
    return this.line.style;
  }

  setLineWidth(width: number): void {
    this.line.width = width;
    this.fireDataChanged();
  }

  getLineWidth(): number {
    return this.line.width;
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['randfarbe', this.line.color], ['randart', this.line.style], ['randstärke', this.line.width]];
  }
}

export abstract class FilledFigure extends LineFigure {
  fill = new FillDescriptor();

  override copy(): Figure {
    const c = super.copy() as FilledFigure;
    c.fill = this.fill.copy();
    return c;
  }

  protected override beforeDrawing(p: Picture): void {
    super.beforeDrawing(p);
    p.setFill(this.fill);
  }

  setFillStyle(style: FillStyle): void {
    this.fill.style = style;
    this.fireDataChanged();
  }

  getFillStyle(): FillStyle {
    return this.fill.style;
  }

  setFillColor(color: Color): void {
    this.fill.color = color;
    this.fireDataChanged();
  }

  getFillColor(): Color {
    return this.fill.color;
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['füllfarbe', this.fill.color], ['füllart', this.fill.style]];
  }
}

// ----------------------------------------------------------------- Rectangle

export class Rectangle extends FilledFigure {
  width = 20;
  height = 20;

  protected drawObject(p: Picture): void {
    p.drawRect(this.width, this.height);
  }

  scaleInternal(factor: number): void {
    this.width *= factor;
    this.height *= factor;
  }

  setWidth(width: number): void {
    this.width = width;
    this.fireLayoutChanged();
  }

  getWidth(): number {
    return this.width;
  }

  setHeight(height: number): void {
    this.height = height;
    this.fireLayoutChanged();
  }

  getHeight(): number {
    return this.height;
  }

  setCorners(left: number, top: number, right: number, bottom: number): void {
    this.writeBox({ left, top, right, bottom });
    this.fireDataChanged();
  }

  setLeftTop(left: number, top: number): void {
    this.moveTo(left + this.width / 2, top - this.height / 2);
  }

  setRightBottom(right: number, bottom: number): void {
    this.moveTo(right - this.width / 2, bottom + this.height / 2);
  }

  getLeft(): number {
    return this.getX() - this.width / 2;
  }

  getRight(): number {
    return this.getX() + this.width / 2;
  }

  getTop(): number {
    return this.getY() + this.height / 2;
  }

  getBottom(): number {
    return this.getY() - this.height / 2;
  }

  private box() {
    return { left: this.getLeft(), right: this.getRight(), top: this.getTop(), bottom: this.getBottom() };
  }

  private writeBox(b: { left: number; right: number; top: number; bottom: number }): void {
    this.width = Math.abs(b.right - b.left);
    this.height = Math.abs(b.top - b.bottom);
    this.moveTo((b.right + b.left) / 2, (b.top + b.bottom) / 2);
  }

  setLeft(left: number): void {
    const b = this.box();
    b.left = left;
    if (b.left > b.right) b.right = b.left + this.width;
    this.writeBox(b);
  }

  setRight(right: number): void {
    const b = this.box();
    b.right = right;
    if (b.left > b.right) b.left = b.right - this.width;
    this.writeBox(b);
  }

  setTop(top: number): void {
    const b = this.box();
    b.top = top;
    if (b.bottom > b.top) b.bottom = b.top - this.height;
    this.writeBox(b);
  }

  setBottom(bottom: number): void {
    const b = this.box();
    b.bottom = bottom;
    if (b.bottom > b.top) b.top = b.bottom + this.height;
    this.writeBox(b);
  }

  getBalancePoint(): BalancePoint {
    return { weight: this.width * this.height, x: this.getX(), y: this.getY() };
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['breite', this.width], ['höhe', this.height]];
  }
}

export class Square extends FilledFigure {
  side = 20;

  protected drawObject(p: Picture): void {
    p.drawRect(this.side, this.side);
  }

  scaleInternal(factor: number): void {
    this.side *= factor;
  }

  setSide(side: number): void {
    this.side = side;
    this.fireLayoutChanged();
  }

  getSide(): number {
    return this.side;
  }

  setLeftTop(left: number, top: number): void {
    this.moveTo(left + this.side / 2, top - this.side / 2);
  }

  setRightBottom(right: number, bottom: number): void {
    this.moveTo(right - this.side / 2, bottom + this.side / 2);
  }

  getBalancePoint(): BalancePoint {
    return { weight: this.side * this.side, x: this.getX(), y: this.getY() };
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['seitenlänge', this.side]];
  }
}

export class Circle extends FilledFigure {
  radius = 10;

  protected drawObject(p: Picture): void {
    p.drawEllipse(this.radius, this.radius);
  }

  scaleInternal(factor: number): void {
    this.radius *= factor;
  }

  setRadius(radius: number): void {
    this.radius = radius;
    this.fireLayoutChanged();
  }

  getRadius(): number {
    return this.radius;
  }

  setCenter(x: number, y: number): void {
    this.moveTo(x, y);
  }

  setCenterX(x: number): void {
    this.setX(x);
  }

  getCenterX(): number {
    return this.getX();
  }

  setCenterY(y: number): void {
    this.setY(y);
  }

  getCenterY(): number {
    return this.getY();
  }

  getBalancePoint(): BalancePoint {
    return { weight: this.radius * this.radius * Math.PI, x: this.getX(), y: this.getY() };
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['radius', this.radius]];
  }
}

export class Ellipse extends FilledFigure {
  radiusX = 10;
  radiusY = 10;

  protected drawObject(p: Picture): void {
    p.drawEllipse(this.radiusX, this.radiusY);
  }

  scaleInternal(factor: number): void {
    this.radiusX *= factor;
    this.radiusY *= factor;
  }

  setCenter(x: number, y: number): void {
    this.moveTo(x, y);
  }

  setRadiusX(r: number): void {
    this.radiusX = r;
    this.fireLayoutChanged();
  }

  getRadiusX(): number {
    return this.radiusX;
  }

  setRadiusY(r: number): void {
    this.radiusY = r;
    this.fireLayoutChanged();
  }

  getRadiusY(): number {
    return this.radiusY;
  }

  setCenterX(x: number): void {
    this.setX(x);
  }

  getCenterX(): number {
    return this.getX();
  }

  setCenterY(y: number): void {
    this.setY(y);
  }

  getCenterY(): number {
    return this.getY();
  }

  getBalancePoint(): BalancePoint {
    return { weight: this.radiusX * this.radiusY * Math.PI, x: this.getX(), y: this.getY() };
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['radiusX', this.radiusX], ['radiusY', this.radiusY]];
  }
}

export class Triangle extends FilledFigure {
  points: P[] = [
    { x: -10, y: 0 },
    { x: 10, y: 0 },
    { x: 0, y: 10 },
  ];

  constructor() {
    super();
    this.recenter();
  }

  protected drawObject(p: Picture): void {
    p.drawPolygon(this.points);
  }

  scaleInternal(factor: number): void {
    for (const pt of this.points) {
      pt.x *= factor;
      pt.y *= factor;
    }
  }

  setCorners(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    this.resetTransformation();
    this.points = [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
      { x: x3, y: y3 },
    ];
    this.recenter();
    this.fireDataChanged();
  }

  mirrorX(): void {
    for (const pt of this.points) pt.x = -pt.x;
    this.fireDataChanged();
  }

  mirrorY(): void {
    for (const pt of this.points) pt.y = -pt.y;
    this.fireDataChanged();
  }

  override copy(): Figure {
    const c = super.copy() as Triangle;
    c.points = this.points.map((pt) => ({ ...pt }));
    return c;
  }

  getBalancePoint(): BalancePoint {
    const [a, b, c] = this.points;
    const area = Math.abs((a.x - b.x) * (a.y - c.y) - (a.y - b.y) * (a.x - c.x));
    return { weight: area, x: this.getX(), y: this.getY() };
  }

  private recenter(): void {
    let x = 0;
    let y = 0;
    for (const pt of this.points) {
      x += pt.x;
      y += pt.y;
    }
    x /= 3;
    y /= 3;
    this.moveInternal(x + this.getX(), y + this.getY());
    for (const pt of this.points) {
      pt.x -= x;
      pt.y -= y;
    }
  }
}

export class Line extends LineFigure {
  length = Math.sqrt(800);

  constructor() {
    super();
    this.transform = this.transform.setAngle(-Math.PI / 4);
    this.line.width = 0.5;
  }

  protected drawObject(p: Picture): void {
    p.drawLine(-this.length / 2, 0, this.length / 2, 0);
  }

  scaleInternal(factor: number): void {
    this.length *= factor;
  }

  private ends(): { a: Vec; b: Vec } {
    return {
      a: this.transform.transformPoint(-this.length / 2, 0),
      b: this.transform.transformPoint(this.length / 2, 0),
    };
  }

  private writeBack(a: Vec, b: Vec): void {
    this.resetTransformation();
    const v = new Vec(b.x - a.x, b.y - a.y);
    this.length = v.length();
    this.transform = this.transform.setTranslation((a.x + b.x) / 2, (a.y + b.y) / 2).rotate(v.angle());
    this.fireDataChanged();
  }

  setX1(x: number): void {
    const { a, b } = this.ends();
    this.writeBack(a.setX(x), b);
  }

  getX1(): number {
    return this.ends().a.x;
  }

  setY1(y: number): void {
    const { a, b } = this.ends();
    this.writeBack(a.setY(y), b);
  }

  getY1(): number {
    return this.ends().a.y;
  }

  setX2(x: number): void {
    const { a, b } = this.ends();
    this.writeBack(a, b.setX(x));
  }

  getX2(): number {
    return this.ends().b.x;
  }

  setY2(y: number): void {
    const { a, b } = this.ends();
    this.writeBack(a, b.setY(y));
  }

  getY2(): number {
    return this.ends().b.y;
  }

  setPoint1(x: number, y: number): void {
    this.writeBack(new Vec(x, y), this.ends().b);
  }

  setPoint2(x: number, y: number): void {
    this.writeBack(this.ends().a, new Vec(x, y));
  }

  setPoints(x1: number, y1: number, x2: number, y2: number): void {
    this.writeBack(new Vec(x1, y1), new Vec(x2, y2));
  }

  getBalancePoint(): BalancePoint {
    return { weight: this.length * this.line.width, x: this.getX(), y: this.getY() };
  }

  override describe(): [string, unknown][] {
    const { a, b } = this.ends();
    return [...super.describe(), ['x1', a.x], ['y1', a.y], ['x2', b.x], ['y2', b.y]];
  }
}

export class Polygon extends FilledFigure {
  points: P[] = [];
  private weight = 0;

  constructor() {
    super();
    this.line.width = 0.5;
  }

  protected drawObject(p: Picture): void {
    if (this.fill.style !== 'durchsichtig') {
      p.drawPolygon(this.points);
    } else {
      for (let i = 1; i < this.points.length; i++) {
        const a = this.points[i - 1];
        const b = this.points[i];
        p.drawLine(a.x, a.y, b.x, b.y);
      }
    }
  }

  scaleInternal(factor: number): void {
    for (const pt of this.points) {
      pt.x *= factor;
      pt.y *= factor;
    }
    this.updatePolygon();
  }

  getBalancePoint(): BalancePoint {
    return { weight: this.weight, x: this.getX(), y: this.getY() };
  }

  isValid(): boolean {
    return this.points.length > 1;
  }

  addPoint(p: Vec): void {
    this.points.push({ x: p.x - this.getX(), y: p.y - this.getY() });
    this.updatePolygon();
    this.fireLayoutChanged();
  }

  private updatePolygon(): void {
    const pts = this.points;
    if (pts.length === 0) return;
    let x = 0;
    let y = 0;
    this.weight = 0;
    if (this.fill.style !== 'durchsichtig') {
      let a = pts[pts.length - 1];
      for (const b of pts) {
        const w = a.x * b.y - b.x * a.y;
        this.weight += w;
        x += (a.x + b.x) * w;
        y += (a.y + b.y) * w;
        a = b;
      }
      x /= 6;
      y /= 6;
      this.weight /= 2;
    } else {
      let a = pts[0];
      for (let i = 1; i < pts.length; i++) {
        const b = pts[i];
        const lw = Math.hypot(b.x - a.x, b.y - a.y) * this.line.width;
        x += ((a.x + b.x) * lw) / 2;
        y += ((b.y + b.y) * lw) / 2; // sic, as in the original library
        this.weight += lw;
        a = b;
      }
    }
    if (this.weight > 0) {
      x /= this.weight;
      y /= this.weight;
    } else {
      x = 0;
      y = 0;
    }
    this.moveInternal(x, y);
    for (const pt of pts) {
      pt.x -= x;
      pt.y -= y;
    }
  }

  override copy(): Figure {
    const c = super.copy() as Polygon;
    c.points = this.points.map((pt) => ({ ...pt }));
    return c;
  }
}

/** The turtle's arrow. */
export class Pen extends FilledFigure {
  private static readonly SHAPE: P[] = [
    { x: -5, y: 10 },
    { x: 20, y: 0 },
    { x: -5, y: -10 },
  ];

  constructor() {
    super();
    this.line.color = NAMED_COLORS.schwarz;
    this.fill.color = new Color(255, 0, 0, 128);
    this.fill.style = 'ausgemalt';
  }

  protected drawObject(p: Picture): void {
    p.drawPolygon(Pen.SHAPE);
  }

  scaleInternal(): void {
    // the pen is no real figure, scaling has no effect
  }

  override fireLayoutChanged(): void {
    // the pen is not considered for layouting
    this.fireDataChanged();
  }

  getBalancePoint(): BalancePoint {
    return { weight: 0, x: this.getX(), y: this.getY() };
  }

  getPoint(): Vec {
    return new Vec(this.getX(), this.getY());
  }
}

// --------------------------------------------------------------------- Group

export class Group extends Figure implements FigureGroup {
  members: Figure[] = [];
  protected autoCenter = true;

  scaleInternal(factor: number): void {
    this.transform = this.transform.scaled(factor);
  }

  addFigure(figure: Figure): void {
    let grp: FigureGroup | null = this;
    while (grp !== null) {
      if (grp === (figure as unknown)) throw new EosLibError('Eine Gruppe kann sich nicht selbst enthalten.');
      grp = grp.getParentGroup();
    }
    figure.replaceGroup(this);
    this.members.push(figure);
    figure.changeTransformation(this);
    this.fireLayoutChanged();
  }

  copyFigure(figure: Figure): void {
    this.addFigure(figure.copy());
  }

  removeFigure(figure: Figure): void {
    const idx = this.members.indexOf(figure);
    if (idx >= 0) this.members.splice(idx, 1);
    figure.restoreTransformation(this);
    this.fireLayoutChanged();
  }

  removeAll(): void {
    for (const f of this.members) f.restoreTransformation(this);
    this.members = [];
    this.fireLayoutChanged();
  }

  getGroup(): Group {
    return this;
  }

  getParentGroup(): FigureGroup | null {
    return this.group;
  }

  protected drawObject(p: Picture): void {
    for (const m of this.members) m.draw(p);
  }

  override fireLayoutChanged(): void {
    this.recenter();
    super.fireLayoutChanged();
  }

  setLineColor(color: Color): void {
    for (const m of this.members) if (m instanceof LineFigure || m instanceof Group) m.setLineColor(color);
  }

  setLineStyle(style: LineStyle): void {
    for (const m of this.members) if (m instanceof LineFigure || m instanceof Group) m.setLineStyle(style);
  }

  setLineWidth(width: number): void {
    for (const m of this.members) if (m instanceof LineFigure || m instanceof Group) m.setLineWidth(width);
  }

  setFillStyle(style: FillStyle): void {
    for (const m of this.members) if (m instanceof FilledFigure || m instanceof Group) m.setFillStyle(style);
  }

  setFillColor(color: Color): void {
    for (const m of this.members) if (m instanceof FilledFigure || m instanceof Group) m.setFillColor(color);
  }

  mirrorX(): void {
    this.transform = this.transform.mirrorX();
    this.fireLayoutChanged();
  }

  mirrorY(): void {
    this.transform = this.transform.mirrorY();
    this.fireLayoutChanged();
  }

  override copy(): Figure {
    const g = super.copy() as Group;
    g.members = this.members.map((m) => {
      const c = m.copy();
      c.group = g;
      return c;
    });
    return g;
  }

  private setCenterInternal(x: number, y: number): void {
    const dx = this.getX() - x;
    const dy = this.getY() - y;
    for (const m of this.members) m.moveInternal(dx, dy);
    this.moveToInternal(x, y);
  }

  setCenter(x: number, y: number): void {
    this.autoCenter = false;
    this.setCenterInternal(x, y);
    markDirty();
  }

  private recenter(): void {
    if (!this.autoCenter) return;
    const bp = this.getBalancePoint();
    this.setCenterInternal(bp.x + this.getX(), bp.y + this.getY());
  }

  getBalancePoint(): BalancePoint {
    let weight = 0;
    let x = 0;
    let y = 0;
    for (const m of this.members) {
      const bp = m.getBalancePoint();
      if (bp.weight > 0) {
        weight += bp.weight;
        x += bp.x * bp.weight;
        y += bp.y * bp.weight;
      }
    }
    return weight !== 0 ? { weight, x: x / weight, y: y / weight } : { weight: 0, x: 0, y: 0 };
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['mitglieder', this.members.length]];
  }
}

// -------------------------------------------------------------------- Turtle

export class Plotter extends Group {
  pen: Pen;
  private isPlotting = true;
  private polygon: Polygon | null = null;

  constructor() {
    super();
    this.pen = new Pen();
    this.addFigure(this.pen);
    this.startPlot();
  }

  protected override drawObject(p: Picture): void {
    for (const m of this.members) if (m !== this.pen) m.draw(p);
    this.pen.draw(p);
  }

  turnLeft(angle: number): void {
    this.pen.rotate(angle);
  }

  turnRight(angle: number): void {
    this.pen.rotate(-angle);
  }

  private appendPosition(): void {
    if (this.isPlotting && this.polygon) this.polygon.addPoint(this.pen.getPoint());
  }

  private finishPlot(): void {
    this.isPlotting = false;
    if (this.polygon && !this.polygon.isValid()) this.removeFigure(this.polygon);
    markDirty();
  }

  private startPlot(): void {
    if (this.polygon === null) {
      this.polygon = new Polygon();
      this.polygon.line.color = NAMED_COLORS.schwarz;
      this.polygon.fill.style = 'durchsichtig';
    } else {
      const next = new Polygon();
      next.fill = this.polygon.fill.copy();
      next.line = this.polygon.line.copy();
      if (!this.polygon.isValid()) this.removeFigure(this.polygon);
      this.polygon = next;
    }
    this.addFigure(this.polygon);
    this.isPlotting = true;
    this.appendPosition();
  }

  getPenX(): number {
    return this.pen.getAbsolutePosition().x;
  }

  getPenY(): number {
    return this.pen.getAbsolutePosition().y;
  }

  setPenX(x: number): void {
    this.movePenTo(x, this.pen.getAbsolutePosition().y);
  }

  setPenY(y: number): void {
    this.movePenTo(this.pen.getAbsolutePosition().x, y);
  }

  movePenTo(x: number, y: number): void {
    const loc = this.pen.getRelativePosition(new Vec(x, y));
    this.pen.moveTo(loc.x, loc.y);
    this.appendPosition();
  }

  getAngle(): number {
    return this.pen.getRotation();
  }

  setAngle(angle: number): void {
    this.pen.setRotation(angle);
  }

  moveForward(length: number): void {
    const a = this.pen.transform.angle;
    this.pen.move(Math.cos(a) * length, Math.sin(a) * length);
    this.appendPosition();
  }

  moveBackward(length: number): void {
    this.moveForward(-length);
  }

  startPlotting(): void {
    if (!this.isPlotting) this.startPlot();
  }

  stopPlotting(): void {
    if (this.isPlotting) this.finishPlot();
  }

  setPenVisible(visible: boolean): void {
    this.pen.setVisible(visible);
  }

  getPenVisible(): boolean {
    return this.pen.getVisible();
  }

  override setLineColor(color: Color): void {
    this.startPlot();
    this.polygon!.setLineColor(color);
  }

  getLineColor(): Color {
    return this.polygon!.getLineColor();
  }

  override setLineStyle(style: LineStyle): void {
    this.startPlot();
    this.polygon!.setLineStyle(style);
  }

  override setLineWidth(width: number): void {
    this.startPlot();
    this.polygon!.setLineWidth(width);
  }

  getLineWidth(): number {
    return this.polygon!.getLineWidth();
  }

  override setFillStyle(style: FillStyle): void {
    this.startPlot();
    this.polygon!.setFillStyle(style);
  }

  override setFillColor(color: Color): void {
    this.startPlot();
    this.polygon!.setFillColor(color);
  }

  clearAll(): void {
    this.removeAll();
    this.pen = new Pen();
    this.addFigure(this.pen);
    this.startPlot();
  }

  override copy(): Figure {
    const g = super.copy() as Plotter;
    const penIndex = this.members.indexOf(this.pen);
    g.pen = (penIndex >= 0 ? g.members[penIndex] : this.pen.copy()) as Pen;
    if (this.polygon) {
      const polyIndex = this.members.indexOf(this.polygon);
      g.polygon = (polyIndex >= 0 ? g.members[polyIndex] : this.polygon.copy()) as Polygon;
    }
    return g;
  }

  override describe(): [string, unknown][] {
    const pos = this.pen.getAbsolutePosition();
    return [
      ['turtleX', pos.x],
      ['turtleY', pos.y],
      ['kurs', normalizeAngle(this.getAngle())],
      ['stift', this.isPlotting ? 'ab' : 'auf'],
      ['turtleSichtbar', this.pen.visible],
    ];
  }
}

// ----------------------------------------------------------------- TextField

export class TextField extends Rectangle {
  private vertical: Alignment = 'zentriert';
  private horizontal: Alignment = 'zentriert';
  private autoadjust = true;
  private dirty = false;
  private size = 16;
  private color: Color = NAMED_COLORS.schwarz;
  private hideBorder = false;
  private text: string[] = [];
  private fontname: string | null = null;

  protected override beforeDrawing(p: Picture): void {
    super.beforeDrawing(p);
    if (this.dirty && this.autoadjust) {
      p.setFont(this.fontname, this.size);
      p.setTextAlignment(this.vertical, this.horizontal);
      const dim = p.getTextDimension(this.text);
      this.width = dim.width;
      this.height = dim.height;
      this.dirty = false;
    }
  }

  protected override drawObject(p: Picture): void {
    if (!this.hideBorder) super.drawObject(p);
    p.setFont(this.fontname, this.size);
    p.setTextAlignment(this.vertical, this.horizontal);
    p.setTextColor(this.color);
    p.drawText(this.text, -this.width / 2, -this.height / 2, this.width, this.height);
  }

  private changed(): void {
    this.dirty = true;
    this.fireDataChanged();
  }

  appendLine(text: string): void {
    this.text.push(...text.split('\n'));
    this.changed();
  }

  deleteLine(): void {
    if (this.text.length > 0) {
      this.text.pop();
      this.changed();
    }
  }

  setTextColor(color: Color): void {
    this.color = color;
    this.fireDataChanged();
  }

  getTextColor(): Color {
    return this.color;
  }

  setHideBorder(hide: boolean): void {
    this.hideBorder = hide;
    this.fireDataChanged();
  }

  getHideBorder(): boolean {
    return this.hideBorder;
  }

  setTextSize(size: number): void {
    this.size = size;
    this.changed();
  }

  getTextSize(): number {
    return this.size;
  }

  setFont(name: string): void {
    this.fontname = name;
    this.changed();
  }

  getFont(): string {
    return this.fontname ?? '';
  }

  setAlignmentVertical(a: Alignment): void {
    this.vertical = a;
    this.changed();
  }

  getAlignmentVertical(): Alignment {
    return this.vertical;
  }

  setAlignmentHorizontal(a: Alignment): void {
    this.horizontal = a;
    this.changed();
  }

  getAlignmentHorizontal(): Alignment {
    return this.horizontal;
  }

  setAutoAdjust(auto: boolean): void {
    this.autoadjust = auto;
    this.changed();
  }

  getAutoAdjust(): boolean {
    return this.autoadjust;
  }

  override copy(): Figure {
    const c = super.copy() as TextField;
    c.text = [...this.text];
    return c;
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['text', this.text.join(' / ')]];
  }
}

// ------------------------------------------------------------------- Graphic

export class Graphic extends Rectangle {
  private mode: ImageScaling = 'fit';
  private image: string | null = null;

  constructor() {
    super();
    this.fill.style = 'durchsichtig';
    this.line.style = 'unsichtbar';
  }

  protected override drawObject(p: Picture): void {
    super.drawObject(p);
    if (this.image) p.drawImage(this.image, -this.width / 2, -this.height / 2, this.width, this.height, this.mode);
  }

  loadImage(name: string): void {
    this.image = name;
    this.fireDataChanged();
  }

  stretchImage(): void {
    this.mode = 'stretch';
    this.fireDataChanged();
  }

  cutImage(): void {
    this.mode = 'cut';
    this.fireDataChanged();
  }

  fitImage(): void {
    this.mode = 'fit';
    this.fireDataChanged();
  }

  override describe(): [string, unknown][] {
    return [...super.describe(), ['bild', this.image ?? '']];
  }
}

// -------------------------------------------------------------------- Window

export class EosWindow implements FigureGroup {
  members: Figure[] = [];
  gridColor = new Color(128, 128, 128);
  backgroundColor: Color = NAMED_COLORS.weiß;
  gridVisible = true;
  gridWidth = 10;
  zoom = 1;
  centerX = 0;
  centerY = 0;
  title = '';
  width = 200;
  height = 200;
  top = 0;
  left = 0;
  cursorX = 0;
  cursorY = 0;
  cursorDown = false;
  cursorClick = false;

  addFigure(figure: Figure): void {
    figure.replaceGroup(this);
    this.members.push(figure);
    markDirty();
  }

  removeFigure(figure: Figure): void {
    const idx = this.members.indexOf(figure);
    if (idx >= 0) this.members.splice(idx, 1);
  }

  getGroup(): Group | null {
    return null;
  }

  getParentGroup(): FigureGroup | null {
    return null;
  }

  draw(p: Picture): void {
    for (const m of this.members) m.draw(p);
  }

  private set<K extends keyof this>(key: K, value: this[K]): void {
    this[key] = value;
    markDirty();
  }

  setGridColor(c: Color): void {
    this.set('gridColor', c);
  }

  getGridColor(): Color {
    return this.gridColor;
  }

  setBackgroundColor(c: Color): void {
    this.set('backgroundColor', c);
  }

  getBackgroundColor(): Color {
    return this.backgroundColor;
  }

  setHeight(h: number): void {
    this.set('height', h);
  }

  getHeight(): number {
    return this.height;
  }

  setWidth(w: number): void {
    this.set('width', w);
  }

  getWidth(): number {
    return this.width;
  }

  setTop(t: number): void {
    this.top = t;
  }

  getTop(): number {
    return this.top;
  }

  setLeft(l: number): void {
    this.left = l;
  }

  getLeft(): number {
    return this.left;
  }

  move(dx: number, dy: number): void {
    this.left += dx;
    this.top += dy;
  }

  setCenter(x: number, y: number): void {
    this.centerX = x;
    this.centerY = y;
    markDirty();
  }

  setZoom(zoom: number): void {
    this.set('zoom', zoom);
  }

  setGridWidth(w: number): void {
    this.set('gridWidth', w);
  }

  getGridWidth(): number {
    return this.gridWidth;
  }

  turnGridOn(): void {
    this.set('gridVisible', true);
  }

  turnGridOff(): void {
    this.set('gridVisible', false);
  }

  setTitle(t: string): void {
    this.set('title', t);
  }

  getTitle(): string {
    return this.title;
  }

  getCursorX(): number {
    return this.cursorX;
  }

  getCursorY(): number {
    return this.cursorY;
  }

  isCursorDown(): boolean {
    return this.cursorDown;
  }

  isCursorClick(): boolean {
    const click = this.cursorClick;
    this.cursorClick = false;
    return click;
  }

  describe(): [string, unknown][] {
    return [
      ['name', this.title],
      ['hintergrundfarbe', this.backgroundColor],
      ['gitter', this.gridVisible],
      ['figuren', this.members.length],
    ];
  }
}
