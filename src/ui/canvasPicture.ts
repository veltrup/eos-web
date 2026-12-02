// Canvas implementation of Picture, ported from de.lathanda.eos.base.Picture2D.
// World coordinates are millimetres with y pointing up; the canvas works with
// y pointing down, so all y values are negated when drawing.
import { Transform } from '../runtime/geometry';
import type { ImageScaling, Picture } from '../runtime/picture';
import { type Alignment, Color, FillDescriptor, LineDescriptor } from '../runtime/values';

/** Pixels per millimetre at 96 dpi; also used to convert font sizes (size 20 ≈ 5 mm). */
export const PX_PER_MM = 96 / 25.4;

export type ImageSource = (name: string) => HTMLImageElement | null;

type P = { x: number; y: number };

export class CanvasPicture implements Picture {
  private transform = Transform.ID;
  private readonly stack: Transform[] = [];
  private line = new LineDescriptor();
  private fill = new FillDescriptor();
  private textColor = new Color(0, 0, 0);
  private fontSize = 12;
  private fontName: string | null = null;
  private vertical: Alignment = 'obenbündig';
  private horizontal: Alignment = 'linksbündig';
  private readonly hspace = 1;
  private readonly vspace = 1;
  private base: DOMMatrix;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly images: ImageSource,
  ) {
    this.base = ctx.getTransform();
  }

  /** Must be called after the view transform (mm → px) has been set on the context. */
  resetBase(): void {
    this.base = this.ctx.getTransform();
    this.transform = Transform.ID;
    this.stack.length = 0;
  }

  push(): void {
    this.stack.push(this.transform);
    this.ctx.save();
  }

  pop(): void {
    this.ctx.restore();
    this.transform = this.stack.pop() ?? Transform.ID;
  }

  applyTransform(tf: Transform): void {
    const t = this.transform.transform(tf);
    this.transform = t;
    const ctx = this.ctx;
    ctx.setTransform(this.base);
    ctx.translate(t.dx, -t.dy);
    ctx.rotate(-t.angle);
    ctx.scale(t.mirrorx ? -t.scale : t.scale, t.scale);
  }

  setLine(line: LineDescriptor): void {
    this.line = line;
  }

  setFill(fill: FillDescriptor): void {
    this.fill = fill;
  }

  setTextColor(color: Color): void {
    this.textColor = color;
  }

  setFont(name: string | null, size: number): void {
    this.fontName = name;
    this.fontSize = size;
  }

  setTextAlignment(vertical: Alignment, horizontal: Alignment): void {
    this.vertical = vertical;
    this.horizontal = horizontal;
  }

  /** Configures the stroke; false if the line is invisible. */
  private applyLine(width = this.line.width): boolean {
    const ctx = this.ctx;
    ctx.strokeStyle = this.line.color.toCss();
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (this.line.style) {
      case 'gestrichelt':
        ctx.setLineDash([5, 5]);
        break;
      case 'gepunktelt':
        ctx.setLineDash([0.5, 3]);
        break;
      case 'gestrichpunktelt':
        ctx.setLineDash([5, 1, 0.5, 1]);
        break;
      case 'unsichtbar':
        return false;
      default:
        ctx.setLineDash([]);
    }
    return true;
  }

  drawLine(x1: number, y1: number, x2: number, y2: number): void {
    if (!this.applyLine()) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x1, -y1);
    ctx.lineTo(x2, -y2);
    ctx.stroke();
  }

  drawRect(width: number, height: number): void {
    const path = new Path2D();
    path.rect(-width / 2, -height / 2, width, height);
    this.drawShape(path, -width / 2, -height / 2, width, height);
  }

  drawEllipse(radiusX: number, radiusY: number): void {
    const path = new Path2D();
    path.ellipse(0, 0, Math.abs(radiusX), Math.abs(radiusY), 0, 0, Math.PI * 2);
    this.drawShape(path, -Math.abs(radiusX), -Math.abs(radiusY), 2 * Math.abs(radiusX), 2 * Math.abs(radiusY));
  }

  drawPolygon(points: readonly P[]): void {
    if (points.length === 0) return;
    const path = new Path2D();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    points.forEach((p, i) => {
      const y = -p.y;
      if (i === 0) path.moveTo(p.x, y);
      else path.lineTo(p.x, y);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });
    path.closePath();
    this.drawShape(path, minX, minY, maxX - minX, maxY - minY);
  }

  /** Fills (according to the fill style) and outlines a shape; the box is in canvas coordinates. */
  private drawShape(path: Path2D, bx: number, by: number, bw: number, bh: number): void {
    const ctx = this.ctx;
    const color = this.fill.color.toCss();
    switch (this.fill.style) {
      case 'ausgemalt':
        ctx.fillStyle = color;
        ctx.fill(path, 'evenodd');
        break;
      case 'schraffiert':
      case 'kariert': {
        const gap = this.fill.style === 'schraffiert' ? 2 : 5;
        ctx.save();
        ctx.clip(path, 'evenodd');
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.25;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (let y = by + (bh % gap); y < by + bh; y += gap) {
          ctx.moveTo(bx, y);
          ctx.lineTo(bx + bw, y);
        }
        if (this.fill.style === 'kariert') {
          for (let x = bx + (bw % gap); x < bx + bw; x += gap) {
            ctx.moveTo(x, by);
            ctx.lineTo(x, by + bh);
          }
        }
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'durchsichtig':
        break;
    }
    if (this.applyLine()) ctx.stroke(path);
  }

  // ------------------------------------------------------------------ text

  private applyFont(): void {
    const family = this.fontName ? `"${this.fontName}", system-ui, sans-serif` : 'system-ui, sans-serif';
    this.ctx.font = `${this.fontSize / PX_PER_MM}px ${family}`;
  }

  private metrics(): { height: number; descent: number } {
    const m = this.ctx.measureText('Hg');
    const ascent = m.fontBoundingBoxAscent ?? (this.fontSize / PX_PER_MM) * 0.9;
    const descent = m.fontBoundingBoxDescent ?? (this.fontSize / PX_PER_MM) * 0.25;
    return { height: ascent + descent, descent };
  }

  getTextDimension(lines: readonly string[]): { width: number; height: number } {
    this.ctx.save();
    this.applyFont();
    const { height } = this.metrics();
    let width = 0;
    for (const l of lines) width = Math.max(width, this.ctx.measureText(l).width + 2 * this.hspace);
    this.ctx.restore();
    return { width, height: (height + this.vspace) * lines.length + this.vspace };
  }

  drawText(lines: readonly string[], left: number, bottom: number, width: number, height: number): void {
    const ctx = this.ctx;
    this.applyFont();
    ctx.fillStyle = this.textColor.toCss();
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const { height: lineheight, descent } = this.metrics();
    const textheight = (lineheight + this.vspace) * lines.length - this.vspace;
    const dx = left + width / 2;
    const dy = bottom + height / 2;
    let y: number;
    switch (this.vertical) {
      case 'zentriert':
        y = textheight / 2 - lineheight + descent;
        break;
      case 'rechtsbündig':
      case 'untenbündig':
        y = -height / 2 + textheight - lineheight + this.vspace + descent;
        break;
      default:
        y = height / 2 - this.vspace - lineheight + descent;
    }
    for (const text of lines) {
      const tw = ctx.measureText(text).width;
      let x: number;
      switch (this.horizontal) {
        case 'zentriert':
          x = -tw / 2;
          break;
        case 'rechtsbündig':
        case 'untenbündig':
          x = width / 2 - tw - this.hspace;
          break;
        default:
          x = -width / 2 + this.hspace;
      }
      ctx.fillText(text, dx + x, -(dy + y));
      y -= lineheight + this.vspace;
    }
  }

  // ---------------------------------------------------------------- images

  drawImage(name: string, x: number, y: number, width: number, height: number, mode: ImageScaling): void {
    const img = this.images(name);
    if (!img || !img.complete || img.naturalWidth === 0) return;
    const ctx = this.ctx;
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    // destination rectangle in canvas coordinates (top left, size)
    const draw = (sx: number, sy: number, sw: number, sh: number, left: number, bottom: number, w: number, h: number) =>
      ctx.drawImage(img, sx, sy, sw, sh, left, -(bottom + h), w, h);
    if (mode === 'stretch') {
      draw(0, 0, iw, ih, x, y, width, height);
      return;
    }
    const s = iw / ih / (width / height);
    if (mode === 'fit') {
      if (s > 1) draw(0, 0, iw, ih, x, y + height * (0.5 - 0.5 / s), width, height / s);
      else draw(0, 0, iw, ih, x + width * (0.5 - s / 2), y, width * s, height);
    } else if (s > 1) {
      draw(iw * (0.5 - 0.5 / s), 0, iw / s, ih, x, y, width, height);
    } else {
      draw(0, ih * (0.5 - s / 2), iw, ih * s, x, y, width, height);
    }
  }

  // ------------------------------------------------------------------ grid

  drawGrid(minX: number, minY: number, maxX: number, maxY: number, gap: number, color: Color, zoom: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.base);
    ctx.strokeStyle = color.toCss();
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';
    if (gap > 0 && (maxX - minX) / gap < 2000) {
      ctx.lineWidth = 0.25 / zoom;
      ctx.beginPath();
      for (let x = Math.ceil(minX / gap) * gap; x < maxX; x += gap) {
        ctx.moveTo(x, -minY);
        ctx.lineTo(x, -maxY);
      }
      for (let y = Math.ceil(minY / gap) * gap; y < maxY; y += gap) {
        ctx.moveTo(minX, -y);
        ctx.lineTo(maxX, -y);
      }
      ctx.stroke();
    }
    ctx.lineWidth = 1 / zoom;
    ctx.beginPath();
    ctx.moveTo(0, -minY);
    ctx.lineTo(0, -maxY);
    ctx.moveTo(minX, 0);
    ctx.lineTo(maxX, 0);
    ctx.stroke();
    ctx.restore();
  }
}
