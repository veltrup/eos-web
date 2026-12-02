// Vector and Transform, ported from de.lathanda.eos.base.math / layout.
// The transform semantics deliberately follow the original EOS library so that
// programs (especially groups and mirroring) behave exactly as in EOS 2.

export class Vec {
  static readonly ZERO = new Vec(0, 0);

  constructor(readonly x: number, readonly y: number) {}

  add(dx: number, dy: number): Vec {
    return new Vec(this.x + dx, this.y + dy);
  }

  addVec(v: Vec): Vec {
    return new Vec(this.x + v.x, this.y + v.y);
  }

  sub(dx: number, dy: number): Vec {
    return new Vec(this.x - dx, this.y - dy);
  }

  mul(f: number): Vec {
    return new Vec(this.x * f, this.y * f);
  }

  rotate(angle: number): Vec {
    if (this.x === 0 && this.y === 0) return this;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec(this.x * c - this.y * s, this.x * s + this.y * c);
  }

  invertX(): Vec {
    return new Vec(-this.x, this.y);
  }

  setX(x: number): Vec {
    return new Vec(x, this.y);
  }

  setY(y: number): Vec {
    return new Vec(this.x, y);
  }

  length(): number {
    return Math.hypot(this.x, this.y);
  }

  angle(): number {
    return Math.atan2(this.y, this.x);
  }
}

export class Transform {
  static readonly ID = new Transform(Vec.ZERO, 0, false, 1);

  constructor(
    readonly v: Vec,
    readonly angle: number,
    readonly mirrorx: boolean,
    readonly scale: number,
  ) {}

  get dx(): number {
    return this.v.x;
  }

  get dy(): number {
    return this.v.y;
  }

  rotate(angle: number): Transform {
    return this.mirrorx
      ? new Transform(this.v, this.angle - angle, true, this.scale)
      : new Transform(this.v, this.angle + angle, false, this.scale);
  }

  rotateAround(x: number, y: number, angle: number): Transform {
    return this.mirrorx
      ? new Transform(this.v.sub(-x, y).rotate(-angle).add(-x, y), this.angle - angle, true, this.scale)
      : new Transform(this.v.sub(x, y).rotate(angle).add(x, y), this.angle + angle, false, this.scale);
  }

  mirrorX(): Transform {
    return new Transform(this.v.invertX(), -this.angle, !this.mirrorx, this.scale);
  }

  mirrorY(): Transform {
    return new Transform(this.v.invertX(), Math.PI - this.angle, !this.mirrorx, this.scale);
  }

  scaled(factor: number): Transform {
    return new Transform(this.v, this.angle, this.mirrorx, this.scale * factor);
  }

  scalePositionAt(x: number, y: number, factor: number): Transform {
    return new Transform(this.v.sub(x, y).mul(factor).add(x, y), this.angle, this.mirrorx, this.scale);
  }

  translate(dx: number, dy: number): Transform {
    return this.mirrorx
      ? new Transform(this.v.add(-dx, dy), this.angle, true, this.scale)
      : new Transform(this.v.add(dx, dy), this.angle, false, this.scale);
  }

  /** Combines this (parent) transform with a child transform. */
  transform(child: Transform): Transform {
    const result = child.mirrorx
      ? new Transform(child.v.mul(this.scale).rotate(-this.angle).addVec(this.v), child.angle, child.mirrorx, child.scale)
      : new Transform(child.v.mul(this.scale).rotate(this.angle).addVec(this.v), child.angle, child.mirrorx, child.scale);
    return this.mirrorx
      ? result.mirrorX().scaled(this.scale).rotate(this.angle)
      : result.scaled(this.scale).rotate(this.angle);
  }

  transformPoint(x: number, y: number): Vec {
    let r = new Vec(x, y);
    if (this.mirrorx) r = r.invertX();
    return r.mul(this.scale).rotate(this.angle).addVec(this.v);
  }

  transformLength(x: number): number {
    return x * this.scale;
  }

  /** Inverse of transform(child): expresses an absolute transform relative to this one. */
  transformBack(child: Transform): Transform {
    const result = child.rotate(-this.angle).scaled(1 / this.scale);
    return new Transform(
      result.v.sub(this.v.x, this.v.y).rotate(-this.angle).mul(1 / this.scale),
      result.angle,
      result.mirrorx,
      result.scale,
    );
  }

  transformBackPoint(x: number, y: number): Vec {
    let r = new Vec(x, y);
    if (this.mirrorx) r = r.invertX();
    return r.sub(this.v.x, this.v.y).rotate(-this.angle).mul(1 / this.scale);
  }

  setTranslation(dx: number, dy: number): Transform {
    return new Transform(new Vec(dx, dy), this.angle, this.mirrorx, this.scale);
  }

  setDx(dx: number): Transform {
    return new Transform(this.v.setX(dx), this.angle, this.mirrorx, this.scale);
  }

  setDy(dy: number): Transform {
    return new Transform(this.v.setY(dy), this.angle, this.mirrorx, this.scale);
  }

  setAngle(angle: number): Transform {
    return new Transform(this.v, angle, this.mirrorx, this.scale);
  }
}

export class BoundingBox {
  left = Infinity;
  right = -Infinity;
  bottom = Infinity;
  top = -Infinity;

  add(p: Vec): void {
    this.left = Math.min(this.left, p.x);
    this.right = Math.max(this.right, p.x);
    this.bottom = Math.min(this.bottom, p.y);
    this.top = Math.max(this.top, p.y);
  }

  get empty(): boolean {
    return this.left > this.right;
  }
}

export interface BalancePoint {
  weight: number;
  x: number;
  y: number;
}
