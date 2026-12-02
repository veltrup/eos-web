// The drawing area: one canvas per EOS window, with zoom, panning and mouse
// coordinates (available to programs as fenster.mausX/mausY/...).
import { CanvasPicture, PX_PER_MM, type ImageSource } from './canvasPicture';
import { EosWindow, getRevision } from '../runtime/figures';

interface View {
  window: EosWindow;
  canvas: HTMLCanvasElement;
  tab: HTMLButtonElement;
  picture: CanvasPicture;
  /** User panning (mm) and zoom on top of the program's settings. */
  panX: number;
  panY: number;
  zoom: number;
  drawn: string;
}

export class Stage {
  private views: View[] = [];
  private active = 0;
  private readonly tabs: HTMLElement;
  private readonly host: HTMLElement;
  private readonly coords: HTMLElement;
  private readonly empty: HTMLElement;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private dirtyView = true;

  constructor(
    root: HTMLElement,
    private readonly images: ImageSource,
  ) {
    this.tabs = root.querySelector('.stage-tabs')!;
    this.host = root.querySelector('.stage-canvas')!;
    this.coords = root.querySelector('.stage-coords')!;
    this.empty = root.querySelector('.stage-empty')!;
    new ResizeObserver(() => this.resize()).observe(this.host);
    this.resize();
    root.querySelector('.zoom-in')?.addEventListener('click', () => this.zoomBy(1.25));
    root.querySelector('.zoom-out')?.addEventListener('click', () => this.zoomBy(0.8));
    root.querySelector('.zoom-reset')?.addEventListener('click', () => this.resetView());
  }

  /** Removes all windows (before a new run). */
  clear(): void {
    for (const v of this.views) {
      v.canvas.remove();
      v.tab.remove();
    }
    this.views = [];
    this.active = 0;
    this.updateChrome();
  }

  /** Creates the canvas for a new EOS window; used as Host.createWindow. */
  createWindow(): EosWindow {
    const window = new EosWindow();
    const canvas = document.createElement('canvas');
    canvas.className = 'stage-surface';
    const ctx = canvas.getContext('2d')!;
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'stage-tab';
    const view: View = { window, canvas, tab, picture: new CanvasPicture(ctx, this.images), panX: 0, panY: 0, zoom: 1, drawn: '' };
    tab.addEventListener('click', () => this.select(this.views.indexOf(view)));
    this.attachMouse(view);
    this.views.push(view);
    this.host.append(canvas);
    this.tabs.append(tab);
    this.resize();
    this.select(this.views.length - 1 === 0 ? 0 : this.active);
    return window;
  }

  private select(index: number): void {
    this.active = Math.max(0, Math.min(index, this.views.length - 1));
    this.updateChrome();
    this.dirtyView = true;
  }

  private updateChrome(): void {
    this.views.forEach((v, i) => {
      v.canvas.hidden = i !== this.active;
      v.tab.classList.toggle('active', i === this.active);
      v.tab.textContent = v.window.title || `Fenster ${i + 1}`;
    });
    this.tabs.hidden = this.views.length < 2;
    this.empty.hidden = this.views.length > 0;
  }

  private resize(): void {
    const r = this.host.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(r.width));
    this.height = Math.max(1, Math.floor(r.height));
    this.dpr = window.devicePixelRatio || 1;
    for (const v of this.views) {
      v.canvas.width = Math.round(this.width * this.dpr);
      v.canvas.height = Math.round(this.height * this.dpr);
      v.canvas.style.width = `${this.width}px`;
      v.canvas.style.height = `${this.height}px`;
    }
    this.dirtyView = true;
  }

  /** Pixels per mm of a view (EOS shows 200 mm in the smaller dimension at zoom 1). */
  private scaleOf(v: View): number {
    const fit = Math.min(this.width, this.height) / 200;
    return Math.max(fit, PX_PER_MM * 0.5) * v.window.zoom * v.zoom;
  }

  private centerOf(v: View): { x: number; y: number } {
    return { x: v.window.centerX + v.panX, y: v.window.centerY + v.panY };
  }

  /** Converts a mouse position (CSS px relative to the canvas) to world mm. */
  private toWorld(v: View, px: number, py: number): { x: number; y: number } {
    const k = this.scaleOf(v);
    const c = this.centerOf(v);
    return { x: (px - this.width / 2) / k + c.x, y: c.y - (py - this.height / 2) / k };
  }

  private attachMouse(v: View): void {
    const c = v.canvas;
    let drag: { x: number; y: number; moved: boolean } | null = null;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      drag = { x: e.offsetX, y: e.offsetY, moved: false };
      v.window.cursorDown = true;
    });
    c.addEventListener('pointermove', (e) => {
      const w = this.toWorld(v, e.offsetX, e.offsetY);
      v.window.cursorX = w.x;
      v.window.cursorY = w.y;
      this.coords.textContent = `x ${w.x.toFixed(1)}  y ${w.y.toFixed(1)}`;
      if (drag && (e.buttons & 1) !== 0) {
        const dx = e.offsetX - drag.x;
        const dy = e.offsetY - drag.y;
        if (drag.moved || Math.hypot(dx, dy) > 4) {
          const k = this.scaleOf(v);
          v.panX -= dx / k;
          v.panY += dy / k;
          drag.x = e.offsetX;
          drag.y = e.offsetY;
          drag.moved = true;
          this.dirtyView = true;
        }
      }
    });
    const up = () => {
      if (drag && !drag.moved) v.window.cursorClick = true;
      drag = null;
      v.window.cursorDown = false;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => (this.coords.textContent = ''));
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoomAt(v, Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
      },
      { passive: false },
    );
    c.addEventListener('dblclick', () => this.resetView());
  }

  private zoomAt(v: View, factor: number, px: number, py: number): void {
    const before = this.toWorld(v, px, py);
    v.zoom = Math.max(0.05, Math.min(50, v.zoom * factor));
    const after = this.toWorld(v, px, py);
    v.panX += before.x - after.x;
    v.panY += before.y - after.y;
    this.dirtyView = true;
  }

  zoomBy(factor: number): void {
    const v = this.views[this.active];
    if (v) this.zoomAt(v, factor, this.width / 2, this.height / 2);
  }

  resetView(): void {
    const v = this.views[this.active];
    if (!v) return;
    v.panX = 0;
    v.panY = 0;
    v.zoom = 1;
    this.dirtyView = true;
  }

  /** Redraws the active window if anything changed; call once per animation frame. */
  render(force = false): void {
    const v = this.views[this.active];
    if (!v) return;
    const key = `${getRevision()}`;
    if (!force && !this.dirtyView && v.drawn === key) return;
    v.drawn = key;
    this.dirtyView = false;
    this.updateChrome();
    this.draw(v);
  }

  private draw(v: View): void {
    const ctx = v.canvas.getContext('2d')!;
    const w = v.window;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = w.backgroundColor.toCss();
    ctx.fillRect(0, 0, this.width, this.height);
    const k = this.scaleOf(v);
    const c = this.centerOf(v);
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(k, k);
    ctx.translate(-c.x, c.y);
    v.picture.resetBase();
    if (w.gridVisible) {
      const hw = this.width / 2 / k;
      const hh = this.height / 2 / k;
      v.picture.drawGrid(c.x - hw, c.y - hh, c.x + hw, c.y + hh, w.gridWidth, w.gridColor, w.zoom * v.zoom);
    }
    w.draw(v.picture);
  }

  /** PNG snapshot of the active window. */
  snapshot(): string | null {
    const v = this.views[this.active];
    if (!v) return null;
    this.draw(v);
    return v.canvas.toDataURL('image/png');
  }
}
