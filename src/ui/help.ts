// Help viewer for the original EOS help pages (topics.xml + HTML files).
import logoUrl from '../data/help/eos2.png';
import topicsXml from '../data/help/topics.xml?raw';

const pages = import.meta.glob('../data/help/*.html', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const pageByFile = new Map<string, string>();
for (const [path, html] of Object.entries(pages)) pageByFile.set(path.split('/').pop()!, html);

interface Topic {
  title: string;
  file: string | null;
  children: Topic[];
}

function parseTopics(): Topic[] {
  // the file contains placeholder tags (<classes>, <info>) that are not well-formed XML
  const cleaned = topicsXml.replace(/<(classes|info)>/g, '');
  const doc = new DOMParser().parseFromString(cleaned, 'application/xml');
  const convert = (el: Element): Topic => ({
    title: el.getAttribute('title') ?? '',
    file: el.getAttribute('html')?.split('/').pop() ?? null,
    children: [...el.children].filter((c) => c.tagName === 'node').map(convert),
  });
  return [...doc.documentElement.children].filter((c) => c.tagName === 'node').map(convert);
}

function body(file: string): string {
  const html = pageByFile.get(file);
  if (!html) return '<p>Diese Seite gibt es nicht.</p>';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('img[src*="eos2.png"]').forEach((img) => img.closest('p')?.remove() ?? img.remove());
  doc.querySelectorAll('script, style').forEach((el) => el.remove());
  doc.querySelectorAll('a[href^="http"]').forEach((a) => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener');
  });
  // the topic tree is on the left in this app
  return doc.body.innerHTML.replace('rechts im Baum', 'links im Baum');
}

export class Help {
  private readonly dialog: HTMLDialogElement;
  private readonly nav: HTMLElement;
  private readonly content: HTMLElement;
  private current = 'default.html';

  constructor(dialog: HTMLDialogElement) {
    this.dialog = dialog;
    this.nav = dialog.querySelector('.help-nav')!;
    this.content = dialog.querySelector('.help-content')!;
    dialog.querySelector<HTMLImageElement>('.help-logo')!.src = logoUrl;
    const render = (topics: Topic[]): string =>
      `<ul>${topics
        .map(
          (t) =>
            `<li>${t.file ? `<a href="#" data-file="${t.file}">${t.title}</a>` : `<span>${t.title}</span>`}${t.children.length ? render(t.children) : ''}</li>`,
        )
        .join('')}</ul>`;
    this.nav.innerHTML = render(parseTopics());
    const follow = (e: Event) => {
      const a = (e.target as HTMLElement).closest('a');
      if (!a) return;
      const file = a.dataset.file ?? a.getAttribute('href') ?? '';
      if (/^https?:/.test(file)) return;
      e.preventDefault();
      if (file.endsWith('.html')) this.show(file.split('/').pop()!);
    };
    this.nav.addEventListener('click', follow);
    this.content.addEventListener('click', follow);
    // narrow screens: the topic tree is shown instead of the page
    const toggle = dialog.querySelector<HTMLButtonElement>('.help-topics')!;
    toggle.addEventListener('click', () => this.showTopics(!dialog.classList.contains('show-topics')));
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });
  }

  open(file = this.current): void {
    this.show(file);
    if (!this.dialog.open) this.dialog.showModal();
  }

  /** Opens the help page of an EOS class or keyword if there is one. */
  openFor(word: string): void {
    const w = word
      .toLowerCase()
      .replace(/ü/g, 'ue')
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ß/g, 'ss');
    const map: Record<string, string> = {
      turtle: 'turtle.html',
      wiederhole: 'wiederholungen.html',
      wenn: 'bedingteanweisung.html',
      methode: 'methoden.html',
      anweisung: 'methoden.html',
      klasse: 'klassen.html',
      fuer: 'fuer.html',
      programm: 'programm.html',
      einfuegen: 'einfuegen.html',
    };
    const file = map[w] ?? `${w}.html`;
    this.open(pageByFile.has(file) ? file : 'default.html');
  }

  private showTopics(visible: boolean): void {
    this.dialog.classList.toggle('show-topics', visible);
    this.dialog.querySelector('.help-topics')!.setAttribute('aria-expanded', String(visible));
    if (visible) this.nav.querySelector<HTMLElement>('a.active')?.scrollIntoView({ block: 'center' });
  }

  private show(file: string): void {
    this.showTopics(false);
    this.current = file;
    this.content.innerHTML = body(file);
    this.content.scrollTop = 0;
    this.nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.file === file));
  }
}
