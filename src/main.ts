// Application shell: wires editor, compiler, runner, stage and side panels together.
import './styles.css';
import logoUrl from './data/help/eos2.png';
import { compile, type CompileResult } from './lang/compiler';
import type { EosError } from './lang/errors';
import { Runner } from './lang/runner';
import { markDirty } from './runtime/figures';
import { completionProvider, formatSource, TEMPLATES } from './ui/assist';
import { Editor } from './ui/editor';
import {
  download,
  droppedFiles,
  ensureWritable,
  EOS_TYPE,
  nativeFiles,
  onLaunchFiles,
  type OpenedFile,
  pickFiles,
  pickSaveTarget,
  PNG_TYPE,
  recallHandle,
  rememberHandle,
  writeFile,
} from './ui/files';
import { Help } from './ui/help';
import { Inspector } from './ui/inspector';
import { Stage } from './ui/stage';
import { renderStructogram } from './ui/structogram';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ------------------------------------------------------------- storage

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`eos.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`eos.${key}`, value);
    } catch {
      /* storage unavailable or full */
    }
  },
};

// ------------------------------------------------------------- examples & images

const baseName = (path: string) => path.split('/').pop()!;

const examples = Object.entries(
  import.meta.glob('./data/examples/*.eos', { query: '?raw', import: 'default', eager: true }) as Record<string, string>,
)
  .map(([path, text]) => ({ name: baseName(path), text }))
  .sort((a, b) => a.name.localeCompare(b.name, 'de'));

const images = new Map<string, HTMLImageElement>();

function registerImage(name: string, url: string): void {
  const img = new Image();
  img.onload = () => markDirty();
  img.src = url;
  images.set(name.toLowerCase(), img);
}

for (const [path, url] of Object.entries(
  import.meta.glob('./data/examples/*.{png,jpg,gif}', { query: '?url', import: 'default', eager: true }) as Record<string, string>,
)) {
  registerImage(baseName(path), url);
}

function imageSource(name: string): HTMLImageElement | null {
  const img = images.get(baseName(name.replace(/\\/g, '/')).toLowerCase());
  return img?.complete && img.naturalWidth > 0 ? img : null;
}

/** Further source files, available to "einfügen". */
const files = new Map<string, string>();
for (const e of examples) files.set(e.name.toLowerCase(), e.text);
try {
  for (const [name, text] of Object.entries(JSON.parse(store.get('files') ?? '{}') as Record<string, string>)) files.set(name, text);
} catch {
  /* ignore broken data */
}

function resolveImport(name: string): string | null {
  const key = baseName(name.replace(/\\/g, '/')).toLowerCase();
  return files.get(key) ?? files.get(`${key}.eos`) ?? null;
}

// ------------------------------------------------------------- UI components

$<HTMLImageElement>('.brand-logo').src = logoUrl;

const stage = new Stage($('#stage'), imageSource);
const inspector = new Inspector($('#variables'));
const help = new Help($<HTMLDialogElement>('#help'));
const structogramPanel = $('#structogram');
const status = $('#status');
const fileNameEl = $('#file-name');
const dirtyEl = $('#file-dirty');

let fileName = store.get('fileName') ?? 'unbenannt.eos';
let savedText = '';
let compiled: CompileResult | null = null;
let compileTimer = 0;
let storeTimer = 0;

const editor = new Editor($('#editor'), {
  onChange: (text) => {
    updateDirty();
    updateHistoryButtons();
    clearTimeout(compileTimer);
    compileTimer = window.setTimeout(() => recompile(), 300);
    clearTimeout(storeTimer);
    storeTimer = window.setTimeout(() => store.set('source', text), 500);
  },
  onBreakpoints: (lines) => {
    if (runner) {
      runner.breakpoints.clear();
      lines.forEach((l) => runner!.breakpoints.add(l));
    }
  },
  complete: completionProvider,
});
inspector.clear();

/** The file on disk the program is saved to (File System Access API only). */
let fileHandle: FileSystemFileHandle | null = null;

function updateHistoryButtons(): void {
  const active = !!runner && !runner.done;
  $<HTMLButtonElement>('#btn-undo').disabled = active || !editor.canUndo;
  $<HTMLButtonElement>('#btn-redo').disabled = active || !editor.canRedo;
}

function updateDirty(): void {
  fileNameEl.textContent = fileName;
  fileNameEl.title = fileHandle ? 'Wird direkt in diese Datei gespeichert' : 'Noch nicht als Datei gespeichert';
  dirtyEl.hidden = editor.value === savedText;
  document.title = `${fileName}${dirtyEl.hidden ? '' : ' •'} – EOS Web`;
}

function loadSource(text: string, name: string, handle: FileSystemFileHandle | null = null): void {
  stopProgram();
  fileHandle = handle;
  void rememberHandle(handle);
  fileName = name;
  store.set('fileName', name);
  editor.value = text;
  savedText = editor.value;
  store.set('source', editor.value);
  store.set('saved', savedText);
  updateDirty();
  updateHistoryButtons();
  recompile();
  stage.clear();
  inspector.clear();
  editor.focus();
}

function confirmDiscard(): boolean {
  return editor.value === savedText || editor.value.trim() === '' || confirm('Die Änderungen am aktuellen Programm gehen verloren. Fortfahren?');
}

// ------------------------------------------------------------- compiling & status

function recompile(): CompileResult {
  compiled = compile(editor.value, { resolveImport });
  editor.setErrors(compiled.errors);
  if (compiled.ast) structogramPanel.innerHTML = renderStructogram(editor.value, compiled.ast) || '';
  else structogramPanel.innerHTML = '<p class="panel-hint">Das Struktogramm erscheint, sobald das Programm fehlerfrei ist.</p>';
  if (!runner || runner.done) showStatus();
  return compiled;
}

function errorItem(e: EosError): string {
  const where = e.pos ? `Zeile ${e.pos.line}` : '';
  return `<li><button type="button" class="error-item" data-start="${e.pos?.start ?? -1}"><span class="error-line">${where}</span><span>${esc(e.message)}</span></button></li>`;
}

function showStatus(): void {
  status.className = 'status';
  if (runner && !runner.done) {
    const paused = runner.state === 'paused';
    status.classList.add(paused ? 'is-paused' : 'is-running');
    const where = paused && runner.current ? ` in Zeile ${runner.current.line}` : '';
    status.innerHTML = `<span class="status-dot"></span>${paused ? 'Angehalten' : 'Programm läuft'}${where} · ${runner.stepCount.toLocaleString('de')} Schritte`;
    return;
  }
  if (runner?.state === 'error' && runner.error) {
    status.classList.add('is-error');
    status.innerHTML = `<strong>Laufzeitfehler</strong><ul class="error-list">${errorItem(runner.error)}</ul>`;
    return;
  }
  const errors = compiled?.errors ?? [];
  if (errors.length) {
    status.classList.add('is-error');
    status.innerHTML = `<strong>${errors.length === 1 ? '1 Fehler' : `${errors.length} Fehler`}</strong><ul class="error-list">${errors.slice(0, 50).map(errorItem).join('')}</ul>`;
    return;
  }
  if (runner?.state === 'finished') {
    status.classList.add('is-ok');
    status.innerHTML = `<span class="status-dot"></span>Programm beendet · ${runner.stepCount.toLocaleString('de')} Schritte`;
    return;
  }
  status.classList.add('is-ok');
  status.innerHTML = '<span class="status-dot"></span>Keine Fehler';
}

status.addEventListener('click', (e) => {
  const item = (e.target as HTMLElement).closest<HTMLElement>('.error-item');
  if (!item) return;
  const start = Number(item.dataset.start);
  const err = [...(compiled?.errors ?? []), ...(runner?.error ? [runner.error] : [])].find((x) => x.pos?.start === start);
  if (err?.pos) editor.select(err.pos);
});

// ------------------------------------------------------------- running

let runner: Runner | null = null;
let lastFrame = 0;
let stepCredit = 0;
let lastInspect = 0;

const btnRun = $<HTMLButtonElement>('#btn-run');
const btnPause = $<HTMLButtonElement>('#btn-pause');
const btnStep = $<HTMLButtonElement>('#btn-step');
const btnStop = $<HTMLButtonElement>('#btn-stop');
const speedInput = $<HTMLInputElement>('#speed');
const speedOut = $<HTMLOutputElement>('#speed-out');

/** Steps per second; Infinity at the right end of the slider. */
function speed(): number {
  const v = Number(speedInput.value);
  return v >= 100 ? Infinity : Math.round(10 ** ((v / 100) * 4));
}

function updateSpeed(): void {
  const s = speed();
  speedOut.textContent = s === Infinity ? 'max' : `${s.toLocaleString('de')}/s`;
  store.set('speed', speedInput.value);
}

speedInput.value = store.get('speed') ?? speedInput.value;
updateSpeed();
speedInput.addEventListener('input', updateSpeed);

function startProgram(paused: boolean): boolean {
  const result = recompile();
  if (!result.program) {
    showStatus();
    const first = result.errors[0];
    if (first?.pos) editor.select(first.pos);
    return false;
  }
  stage.clear();
  stage.resetView();
  runner = new Runner(result.program, { createWindow: () => stage.createWindow() });
  editor.breakpoints.forEach((l) => runner!.breakpoints.add(l));
  if (paused) runner.pause();
  stepCredit = 0;
  lastFrame = performance.now();
  editor.setReadOnly(true);
  updateControls();
  requestAnimationFrame(frame);
  return true;
}

function stopProgram(): void {
  if (runner && !runner.done) runner.stop();
  finishRun();
}

function finishRun(): void {
  editor.setReadOnly(false);
  editor.setCurrent(null);
  if (runner?.state === 'error' && runner.error) {
    editor.setErrors([...(compiled?.errors ?? []), runner.error]);
    if (runner.error.pos) editor.revealLine(runner.error.pos.line);
  }
  updateControls();
  if (runner) inspector.update(runner.execution);
  stage.render(true);
}

function updateControls(): void {
  const active = !!runner && !runner.done;
  const paused = runner?.state === 'paused';
  btnRun.querySelector('span')!.textContent = paused ? 'Weiter' : 'Start';
  btnRun.disabled = active && !paused;
  btnPause.disabled = !active || paused;
  btnStop.disabled = !active;
  updateHistoryButtons();
  document.body.classList.toggle('is-running', active);
  showStatus();
}

function frame(now: number): void {
  if (!runner) return;
  const r = runner;
  const dt = Math.min(now - lastFrame, 100);
  lastFrame = now;
  if (r.state === 'running') {
    const s = speed();
    if (s === Infinity) {
      const until = performance.now() + 12;
      while (r.state === 'running' && performance.now() < until) r.run(500);
    } else {
      stepCredit += (s * dt) / 1000;
      const n = Math.floor(stepCredit);
      stepCredit -= n;
      if (n > 0) r.run(n);
    }
  }
  stage.render();
  const slow = speed() <= 50;
  if (r.state === 'paused' || (r.state === 'running' && slow)) editor.setCurrent(r.current, r.state === 'paused');
  else editor.setCurrent(null);
  if (now - lastInspect > 250 && !$('#variables').hidden) {
    inspector.update(r.execution);
    lastInspect = now;
  }
  if (r.done) {
    finishRun();
    return;
  }
  updateControls();
  requestAnimationFrame(frame);
}

function run(): void {
  if (runner && runner.state === 'paused') {
    runner.resume();
    lastFrame = performance.now();
    updateControls();
    return;
  }
  if (runner && !runner.done) return;
  startProgram(false);
}

function pause(): void {
  runner?.pause();
  updateControls();
}

function step(): void {
  if (!runner || runner.done) {
    startProgram(true);
    return;
  }
  runner.step();
  if (runner.done) finishRun();
  else {
    editor.setCurrent(runner.current, true);
    stage.render();
    inspector.update(runner.execution);
    updateControls();
  }
}

btnRun.addEventListener('click', run);
btnPause.addEventListener('click', pause);
btnStep.addEventListener('click', step);
btnStop.addEventListener('click', stopProgram);

// ------------------------------------------------------------- files

const fileInput = $<HTMLInputElement>('#file-input');

function decode(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

function persistFiles(): void {
  const own: Record<string, string> = {};
  const builtIn = new Set(examples.map((e) => e.name.toLowerCase()));
  for (const [name, text] of files) if (!builtIn.has(name)) own[name] = text;
  store.set('files', JSON.stringify(own));
}

async function openFiles(list: OpenedFile[]): Promise<void> {
  let main: { name: string; text: string; handle: FileSystemFileHandle | null } | null = null;
  const imageNames: string[] = [];
  for (const { file, handle } of list) {
    if (file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name)) {
      registerImage(file.name, URL.createObjectURL(file));
      imageNames.push(file.name);
      continue;
    }
    const text = decode(await file.arrayBuffer());
    files.set(file.name.toLowerCase(), text);
    main ??= { name: file.name, text, handle };
  }
  persistFiles();
  if (main && confirmDiscard()) loadSource(main.text, main.name, main.handle);
  if (imageNames.length) toast(`Bild${imageNames.length > 1 ? 'er' : ''} geladen: ${imageNames.join(', ')}`);
}

async function open(): Promise<void> {
  try {
    const picked = await pickFiles();
    if (picked === null) fileInput.click();
    else if (picked.length) await openFiles(picked);
  } catch (e) {
    toast(`Datei konnte nicht geöffnet werden: ${(e as Error).message}`);
  }
}

fileInput.addEventListener('change', () => {
  if (fileInput.files?.length) void openFiles([...fileInput.files].map((file) => ({ file, handle: null })));
  fileInput.value = '';
});

function markSaved(name: string): void {
  fileName = name;
  savedText = editor.value;
  store.set('saved', savedText);
  store.set('fileName', name);
  files.set(name.toLowerCase(), editor.value);
  persistFiles();
  updateDirty();
}

const eosName = (name: string) => (/\.eos$/i.test(name) ? name : `${name}.eos`);
const fileText = () => editor.value.replace(/\n/g, '\r\n');

/** Saves into the current file; asks for a target when there is none yet. */
async function save(): Promise<void> {
  if (!fileHandle) return saveAs();
  try {
    if (!(await ensureWritable(fileHandle))) return;
    await writeFile(fileHandle, fileText());
    markSaved(fileHandle.name);
    toast(`Gespeichert: ${fileHandle.name}`);
  } catch (e) {
    toast(`Speichern fehlgeschlagen: ${(e as Error).message}`);
  }
}

async function saveAs(): Promise<void> {
  const name = eosName(fileName);
  if (!nativeFiles) {
    download(new Blob([fileText()], { type: 'text/plain;charset=utf-8' }), name);
    markSaved(name);
    return;
  }
  try {
    const handle = await pickSaveTarget(name, EOS_TYPE);
    if (!handle) return;
    await writeFile(handle, fileText());
    fileHandle = handle;
    void rememberHandle(handle);
    markSaved(handle.name);
    toast(`Gespeichert: ${handle.name}`);
  } catch (e) {
    toast(`Speichern fehlgeschlagen: ${(e as Error).message}`);
  }
}

async function exportPng(): Promise<void> {
  const url = stage.snapshot();
  if (!url) return toast('Es gibt noch keine Zeichnung.');
  const name = fileName.replace(/\.eos$/i, '') + '.png';
  if (!nativeFiles) return download(url, name);
  try {
    const handle = await pickSaveTarget(name, PNG_TYPE);
    if (handle) await writeFile(handle, await (await fetch(url)).blob());
  } catch (e) {
    toast(`Export fehlgeschlagen: ${(e as Error).message}`);
  }
}

$('#btn-new').addEventListener('click', () => {
  if (confirmDiscard()) loadSource('', 'unbenannt.eos');
});
$('#btn-open').addEventListener('click', () => void open());
$('#btn-save').addEventListener('click', () => void save());
$('#btn-save-as').addEventListener('click', () => void saveAs());
$('#btn-undo').addEventListener('click', () => editor.undo());
$('#btn-redo').addEventListener('click', () => editor.redo());
$('#btn-format').addEventListener('click', () => {
  if (!runner || runner.done) editor.replaceAll(formatSource(editor.value));
});
$('#btn-png').addEventListener('click', () => void exportPng());

// drag & drop of files onto the page
document.addEventListener('dragover', (e) => {
  if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  void droppedFiles(e.dataTransfer).then(openFiles);
});

// ------------------------------------------------------------- menus

function setupMenu(button: HTMLButtonElement, list: HTMLElement, items: { label: string; detail?: string; action(): void }[]): void {
  list.innerHTML = items
    .map((it, i) => `<button type="button" role="menuitem" data-index="${i}">${esc(it.label)}${it.detail ? `<small>${esc(it.detail)}</small>` : ''}</button>`)
    .join('');
  const close = () => {
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = list.hidden;
    document.querySelectorAll<HTMLElement>('.menu-list').forEach((m) => (m.hidden = true));
    list.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) list.querySelector<HTMLElement>('button')?.focus();
  });
  list.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (!el) return;
    close();
    items[Number(el.dataset.index)].action();
  });
  list.addEventListener('keydown', (e) => {
    const buttons = [...list.querySelectorAll<HTMLElement>('button')];
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length].focus();
    else if (e.key === 'ArrowUp') buttons[(i - 1 + buttons.length) % buttons.length].focus();
    else if (e.key === 'Escape') {
      close();
      button.focus();
    } else return;
    e.preventDefault();
  });
  document.addEventListener('click', (e) => {
    if (!list.contains(e.target as Node)) close();
  });
}

setupMenu(
  $<HTMLButtonElement>('#btn-examples'),
  $('#menu-examples'),
  examples.map((ex) => ({
    label: ex.name.replace(/\.eos$/, '').replace(/_/g, ' '),
    action: () => {
      if (confirmDiscard()) loadSource(ex.text, ex.name);
    },
  })),
);

setupMenu(
  $<HTMLButtonElement>('#btn-templates'),
  $('#menu-templates'),
  TEMPLATES.map((t) => ({
    label: t.label,
    action: () => {
      if (!runner || runner.done) editor.insert(t.text);
    },
  })),
);

// ------------------------------------------------------------- tabs, splitter, theme

const tabs = document.querySelectorAll<HTMLButtonElement>('.tab');
function showTab(name: string): void {
  tabs.forEach((t) => {
    const active = t.dataset.tab === name;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll<HTMLElement>('.tab-panel').forEach((p) => (p.hidden = p.dataset.panel !== name));
  document.querySelector('.tab-tools')!.toggleAttribute('hidden', name !== 'stage');
  if (name === 'stage') stage.render(true);
  if (name === 'variables' && runner) inspector.update(runner.execution);
  store.set('tab', name);
}
tabs.forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab!)));

structogramPanel.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-line]');
  if (el) editor.revealLine(Number(el.dataset.line));
});

const workspace = $('#workspace');
const splitter = $('#splitter');
function setSplit(percent: number): void {
  const p = Math.min(80, Math.max(20, percent));
  workspace.style.setProperty('--split', `${p}%`);
  store.set('split', String(p));
}
setSplit(Number(store.get('split') ?? 50));
splitter.addEventListener('pointerdown', (e) => {
  splitter.setPointerCapture(e.pointerId);
  workspace.classList.add('resizing');
  const move = (ev: PointerEvent) => {
    const r = workspace.getBoundingClientRect();
    setSplit(((ev.clientX - r.left) / r.width) * 100);
  };
  const up = () => {
    workspace.classList.remove('resizing');
    splitter.removeEventListener('pointermove', move);
    splitter.removeEventListener('pointerup', up);
  };
  splitter.addEventListener('pointermove', move);
  splitter.addEventListener('pointerup', up);
});
splitter.addEventListener('keydown', (e) => {
  const current = Number(store.get('split') ?? 50);
  if (e.key === 'ArrowLeft') setSplit(current - 2);
  else if (e.key === 'ArrowRight') setSplit(current + 2);
});

function applyTheme(theme: string | null): void {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  stage.render(true);
}
applyTheme(store.get('theme'));
$('#btn-theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  const next = dark ? 'light' : 'dark';
  store.set('theme', next);
  applyTheme(next);
});

// ------------------------------------------------------------- help & shortcuts

function wordAtCaret(): string {
  const ta = $<HTMLTextAreaElement>('#editor textarea');
  const text = ta.value;
  let a = ta.selectionStart;
  let b = a;
  const isWord = (c: string | undefined) => !!c && /[\p{L}\d_]/u.test(c);
  while (isWord(text[a - 1])) a--;
  while (isWord(text[b])) b++;
  return text.slice(a, b);
}

$('#btn-help').addEventListener('click', () => help.open());

const inTextField = (t: EventTarget | null) => t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type !== 'range');

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'F1') {
    const word = wordAtCaret();
    if (word) help.openFor(word);
    else help.open();
  } else if (e.key === 'F5' && e.shiftKey) stopProgram();
  else if (e.key === 'F5') run();
  else if (e.key === 'F6') pause();
  else if (e.key === 'F8') step();
  else if (mod && !inTextField(e.target) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) editor.redo();
  else if (mod && !inTextField(e.target) && e.key.toLowerCase() === 'z') editor.undo();
  else if (mod && e.shiftKey && e.key.toLowerCase() === 's') void saveAs();
  else if (mod && e.key.toLowerCase() === 's') void save();
  else if (mod && e.key.toLowerCase() === 'o') void open();
  else if (mod && e.altKey && e.key.toLowerCase() === 'n') $('#btn-new').click();
  else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') $('#btn-format').click();
  else if (mod && e.key === 'Enter') run();
  else return;
  e.preventDefault();
});

let toastTimer = 0;
function toast(text: string): void {
  let el = document.querySelector<HTMLElement>('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), 3000);
}

// ------------------------------------------------------------- start up

const initial = store.get('source');
if (initial !== null) {
  editor.value = initial;
  savedText = store.get('saved') ?? editor.value;
} else {
  const first = examples.find((e) => e.name === 'Schneemann.eos') ?? examples[0];
  fileName = first.name;
  editor.value = first.text;
  savedText = editor.value;
}
updateDirty();
recompile();
// reconnect to the file of the last session, so "Speichern" writes there again
void recallHandle().then((handle) => {
  if (handle && handle.name === fileName && !fileHandle) {
    fileHandle = handle;
    updateDirty();
  }
});
// the installed app opens .eos files from the file manager
onLaunchFiles((list) => void openFiles(list));
// keep edits made just before the page is closed or reloaded
addEventListener('pagehide', () => store.set('source', editor.value));
showTab(store.get('tab') ?? 'stage');
updateControls();

if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {
    /* offline support is optional */
  });
}
