# EOS Web

EOS 2 (*Einfache objektorientierte Sprache*) in the browser: a German teaching language
for first steps in object-oriented programming, with figures, turtle graphics and
animations. EOS Web is a complete re-implementation of the Java desktop IDE
[EOS 2](https://eos.lathanda.de/) as a single-page web app that also works offline.

**Try it:** <https://veltrup.github.io/eos-web/>

```
k: KREIS
k.radius := 40
k.füllfarbeSetzen(rot)
wiederhole immer
   k.verschieben(1, 0)
*wiederhole
```

## Features

- **Language:** the full EOS 2 language with classes, methods, `einfügen`, all
  figure classes (Kreis, Ellipse, Rechteck, Quadrat, Dreieck, Linie, Gruppe, Textfeld, Grafik, Turtle, Fenster)
  and the original German error messages
- **Editor:** syntax highlighting, auto completion (Ctrl+Space), templates, auto indent,
  formatting, undo and redo, and errors marked as you type
- **Running programs:**
  - Start, Pause, single step and Stop
  - breakpoints (click a line number)
  - adjustable speed, with the current statement highlighted
- **Output:**
  - drawing area with grid, zoom and pan, PNG export
  - Nassi-Shneiderman diagram (*Struktogramm*)
  - variable inspector
- **Help and examples:** the original EOS help pages and the eight example programs
- **Files:**
  - open, save and save as with native file dialogs (Chromium-based browsers)
  - download fallback in other browsers
  - drag & drop
  - images for `Grafik`
- **Offline:** installable app (PWA); `.eos` files open by double click once installed
- **Usability:** light and dark theme, responsive layout down to phone width

## Development

Requirements: Node.js 24 and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm dev        # development server
pnpm test       # runs all examples and the language tests
pnpm build      # type check and build dist/index.html (one self-contained file)
pnpm preview    # serve the production build
```

The build has no runtime dependencies: Vite and
[vite-plugin-singlefile](https://github.com/richardtallent/vite-plugin-singlefile)
inline everything into `dist/index.html`. A service worker (`public/sw.js`) caches the
app for offline use.

### Project layout

| Path | Content |
| --- | --- |
| `src/lang/` | lexer, parser, compiler to generator functions, step-wise runner |
| `src/runtime/` | EOS classes, figures, colors and the drawing interface |
| `src/ui/` | editor, drawing stage (canvas), structogram, variables, help, file access |
| `src/data/` | language tables, help pages and examples taken from EOS 2 |
| `src/main.ts` | application shell that wires everything together |
| `tests/` | Vitest tests |

### Deployment

Every push to `main` runs the tests, builds the app and deploys it to GitHub Pages
(`.github/workflows/pages.yml`). Pull requests are built and tested only.

## License

EOS Web is based on [EOS 2](https://eos.lathanda.de/) by Peter (Lathanda) Schneider.
EOS was originally created by Martin Pabst. Like EOS 2, EOS Web is licensed under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): free to use, share and adapt for
non-commercial purposes with attribution, under the same license. See [LICENSE](LICENSE)
and [NOTICE](NOTICE) for details.
