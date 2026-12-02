// Shows the global variables of the running program.
import type { Execution } from '../lang/compiler';
import { EosWindow, Figure } from '../runtime/figures';
import { type EType, INTEGER, typeOfValue, UObject } from '../runtime/library';
import { Color } from '../runtime/values';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function formatValue(v: unknown, type?: EType): string {
  if (v === null || v === undefined) return '<span class="iv-null">nichts</span>';
  if (typeof v === 'number') {
    if (type === INTEGER || Number.isInteger(v)) return `<span class="iv-num">${v}</span>`;
    return `<span class="iv-num">${Number(v.toFixed(3))}</span>`;
  }
  if (typeof v === 'boolean') return `<span class="iv-const">${v ? 'wahr' : 'falsch'}</span>`;
  if (typeof v === 'string') return type?.id === 'string' ? `<span class="iv-str">"${esc(v)}"</span>` : `<span class="iv-const">${esc(v)}</span>`;
  if (v instanceof Color) return `<span class="iv-color" style="--c:${v.toCss()}"></span>${esc(v.toString())}`;
  return esc(typeOfValue(v));
}

function attributes(v: unknown): [string, unknown][] | null {
  if (v instanceof UObject) {
    const list: [string, unknown][] = [...v.props].map(([k, val]) => [k.split('.').pop()!, val]);
    const base = v.base instanceof Figure || v.base instanceof EosWindow ? v.base.describe() : [];
    return [...list, ...base];
  }
  if (v instanceof Figure || v instanceof EosWindow) return v.describe();
  return null;
}

export class Inspector {
  private readonly open = new Set<string>();

  constructor(private readonly root: HTMLElement) {
    root.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('[data-var]');
      if (!row) return;
      const name = row.dataset.var!;
      if (this.open.has(name)) this.open.delete(name);
      else this.open.add(name);
      row.classList.toggle('open');
      row.nextElementSibling?.toggleAttribute('hidden');
    });
  }

  clear(message = 'Starte ein Programm, um seine Variablen zu sehen.'): void {
    this.root.innerHTML = `<p class="panel-hint">${message}</p>`;
  }

  update(exec: Execution): void {
    const rows: string[] = [];
    for (const [name, value] of exec.globals) {
      if (name.startsWith('#')) continue;
      const type = exec.globalTypes.get(name);
      const attrs = attributes(value);
      const isOpen = this.open.has(name);
      rows.push(
        `<tr class="${attrs ? 'iv-object' : ''}${isOpen ? ' open' : ''}" ${attrs ? `data-var="${esc(name)}"` : ''}><th>${attrs ? '<span class="iv-caret" aria-hidden="true">▸</span>' : ''}${esc(name)}</th><td class="iv-type">${esc(type?.name ?? '')}</td><td>${formatValue(value, type)}</td></tr>`,
      );
      if (attrs) {
        rows.push(
          `<tr class="iv-attrs"${isOpen ? '' : ' hidden'}><td colspan="3"><table>${attrs.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${formatValue(v)}</td></tr>`).join('')}</table></td></tr>`,
        );
      }
    }
    this.root.innerHTML = rows.length
      ? `<table class="iv-table"><thead><tr><th>Name</th><th>Typ</th><th>Wert</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
      : '<p class="panel-hint">Noch keine Variablen angelegt.</p>';
  }
}
