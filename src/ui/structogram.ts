// Nassi-Shneiderman diagram ("Struktogramm") of a program, rendered as HTML.
import type { Pos, ProgramAst, Stmt, SubDecl } from '../lang/ast';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Source text of a range, collapsed to one line. */
function text(src: string, pos: Pos): string {
  return src.slice(pos.start, pos.end).replace(/\s+/g, ' ').trim();
}

function block(src: string, stmts: Stmt[]): string {
  if (stmts.length === 0) return '<div class="ns-stmt ns-empty">∅</div>';
  return stmts.map((s) => stmt(src, s)).join('');
}

function line(pos: Pos): string {
  return `data-line="${pos.line}"`;
}

function stmt(src: string, s: Stmt): string {
  switch (s.kind) {
    case 'if':
      return `<div class="ns-if" ${line(s.pos)}>
        <div class="ns-cond"><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 L50 10 L100 0" /></svg><span>${esc(text(src, s.cond.pos))}</span></div>
        <div class="ns-branches">
          <div class="ns-branch"><div class="ns-label">ja</div>${block(src, s.then)}</div>
          <div class="ns-branch"><div class="ns-label">nein</div>${block(src, s.else ?? [])}</div>
        </div></div>`;
    case 'times':
    case 'forever':
    case 'with':
      return `<div class="ns-loop" ${line(s.pos)}><div class="ns-head">${esc(text(src, s.pos))}</div><div class="ns-body">${block(src, s.body)}</div></div>`;
    case 'while':
      if (s.pre) {
        return `<div class="ns-loop" ${line(s.pos)}><div class="ns-head">${esc(text(src, s.pos))}</div><div class="ns-body">${block(src, s.body)}</div></div>`;
      }
      return `<div class="ns-loop ns-post" ${line(s.pos)}><div class="ns-body">${block(src, s.body)}</div><div class="ns-head">${esc(text(src, s.endPos))}</div></div>`;
    case 'breakpoint':
      return `<div class="ns-stmt ns-special" ${line(s.pos)}>Haltepunkt</div>`;
    case 'stop':
      return `<div class="ns-stmt ns-special" ${line(s.pos)}>beenden</div>`;
    default:
      return `<div class="ns-stmt" ${line(s.pos)}>${esc(text(src, s.pos))}</div>`;
  }
}

function sub(src: string, d: SubDecl, owner?: string): string {
  const params = d.params.map((p) => `${p.name}: ${p.typeName}`).join(', ');
  const head = `${d.kind === 'method' ? 'methode' : 'anweisung'} ${owner ? `${owner}.` : ''}${d.name}(${esc(params)})${d.returnType ? ` : ${esc(d.returnType)}` : ''}`;
  return `<section class="ns-diagram"><h3>${head}</h3><div class="ns-block">${block(src, d.body)}</div></section>`;
}

export function renderStructogram(src: string, ast: ProgramAst): string {
  const parts = [`<section class="ns-diagram"><h3>Hauptprogramm</h3><div class="ns-block">${block(src, ast.main)}</div></section>`];
  for (const d of ast.subs) parts.push(sub(src, d));
  for (const c of ast.classes) for (const m of c.methods) parts.push(sub(src, m, c.name));
  return parts.join('');
}
