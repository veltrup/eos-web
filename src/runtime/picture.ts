// Drawing surface used by the figures (implemented by the canvas stage).
import type { Transform, Vec } from './geometry';
import type { Alignment, Color, FillDescriptor, LineDescriptor } from './values';

export type ImageScaling = 'fit' | 'cut' | 'stretch';

export interface Picture {
  push(): void;
  pop(): void;
  applyTransform(t: Transform): void;
  setLine(line: LineDescriptor): void;
  setFill(fill: FillDescriptor): void;
  setTextColor(color: Color): void;
  setFont(name: string | null, size: number): void;
  setTextAlignment(vertical: Alignment, horizontal: Alignment): void;
  drawRect(width: number, height: number): void;
  drawEllipse(radiusX: number, radiusY: number): void;
  drawPolygon(points: readonly Vec[] | readonly { x: number; y: number }[]): void;
  drawLine(x1: number, y1: number, x2: number, y2: number): void;
  getTextDimension(lines: readonly string[]): { width: number; height: number };
  drawText(lines: readonly string[], left: number, bottom: number, width: number, height: number): void;
  drawImage(name: string, left: number, bottom: number, width: number, height: number, mode: ImageScaling): void;
}
