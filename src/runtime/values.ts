// Value types of the EOS runtime: colors and the enum-like constants.

export class Color {
  constructor(
    readonly r: number,
    readonly g: number,
    readonly b: number,
    readonly a = 255,
  ) {}

  static fromHex(hex: string): Color {
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    return new Color(n(0), n(2), n(4), hex.length >= 8 ? n(6) : 255);
  }

  toCss(): string {
    return this.a === 255 ? `rgb(${this.r},${this.g},${this.b})` : `rgba(${this.r},${this.g},${this.b},${this.a / 255})`;
  }

  equals(o: unknown): boolean {
    return o instanceof Color && o.r === this.r && o.g === this.g && o.b === this.b && o.a === this.a;
  }

  // java.awt.Color#brighter / #darker
  brighter(): Color {
    const f = 0.7;
    const i = Math.trunc(1 / (1 - f));
    let { r, g, b } = this;
    if (r === 0 && g === 0 && b === 0) return new Color(i, i, i, this.a);
    if (r > 0 && r < i) r = i;
    if (g > 0 && g < i) g = i;
    if (b > 0 && b < i) b = i;
    return new Color(Math.min(Math.trunc(r / f), 255), Math.min(Math.trunc(g / f), 255), Math.min(Math.trunc(b / f), 255), this.a);
  }

  darker(): Color {
    const f = 0.7;
    return new Color(Math.max(Math.trunc(this.r * f), 0), Math.max(Math.trunc(this.g * f), 0), Math.max(Math.trunc(this.b * f), 0), this.a);
  }

  getRed(): number {
    return this.r;
  }

  getGreen(): number {
    return this.g;
  }

  getBlue(): number {
    return this.b;
  }

  getAlpha(): number {
    return this.a;
  }

  toString(): string {
    for (const [name, c] of Object.entries(NAMED_COLORS)) if (c.equals(this)) return name;
    const h = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
    return `#${h(this.r)}${h(this.g)}${h(this.b)}${this.a === 255 ? '' : h(this.a)}`;
  }
}

export const NAMED_COLORS: Record<string, Color> = {
  gelb: new Color(255, 255, 0),
  rot: new Color(255, 0, 0),
  grün: new Color(0, 255, 0),
  blau: new Color(0, 0, 255),
  weiß: new Color(255, 255, 255),
  schwarz: new Color(0, 0, 0),
  braun: new Color(118, 80, 8),
  hellblau: new Color(123, 177, 244),
  hellgrün: new Color(87, 225, 4),
  grau: new Color(128, 128, 128),
  hellgrau: new Color(192, 192, 192),
};

export type LineStyle = 'durchgezogen' | 'gestrichelt' | 'gepunktelt' | 'gestrichpunktelt' | 'unsichtbar';
export type FillStyle = 'ausgemalt' | 'schraffiert' | 'kariert' | 'durchsichtig';
export type Alignment = 'zentriert' | 'linksbündig' | 'rechtsbündig' | 'obenbündig' | 'untenbündig';

export class LineDescriptor {
  constructor(
    public color: Color = NAMED_COLORS.schwarz,
    public style: LineStyle = 'durchgezogen',
    public width = 0.25,
  ) {}

  copy(): LineDescriptor {
    return new LineDescriptor(this.color, this.style, this.width);
  }
}

export class FillDescriptor {
  constructor(
    public color: Color = NAMED_COLORS.weiß,
    public style: FillStyle = 'ausgemalt',
  ) {}

  copy(): FillDescriptor {
    return new FillDescriptor(this.color, this.style);
  }
}
