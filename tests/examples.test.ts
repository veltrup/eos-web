import { describe, expect, it } from 'vitest';
import { compile } from '../src/lang/compiler';
import { Runner } from '../src/lang/runner';
import { EosWindow } from '../src/runtime/figures';
import type { Picture } from '../src/runtime/picture';

const examples = import.meta.glob('../src/data/examples/*.eos', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Picture that only records how many primitives were drawn. */
function countingPicture(): Picture & { count: number } {
  const p = {
    count: 0,
    push() {},
    pop() {},
    applyTransform() {},
    setLine() {},
    setFill() {},
    setTextColor() {},
    setFont() {},
    setTextAlignment() {},
    drawRect() {
      p.count++;
    },
    drawEllipse() {
      p.count++;
    },
    drawPolygon() {
      p.count++;
    },
    drawLine() {
      p.count++;
    },
    getTextDimension(lines: readonly string[]) {
      return { width: Math.max(0, ...lines.map((l) => l.length * 2)), height: lines.length * 5 };
    },
    drawText() {
      p.count++;
    },
    drawImage() {
      p.count++;
    },
  };
  return p;
}

function execute(source: string, maxSteps = 200_000) {
  const result = compile(source);
  expect(result.errors.map((e) => `${e.pos?.line}: ${e.message}`)).toEqual([]);
  const windows: EosWindow[] = [];
  const runner = new Runner(result.program!, {
    createWindow: () => {
      const w = new EosWindow();
      windows.push(w);
      return w;
    },
  });
  runner.run(maxSteps);
  expect(runner.error?.message ?? null).toBeNull();
  return { runner, windows };
}

describe('examples', () => {
  for (const [path, source] of Object.entries(examples)) {
    const name = path.split('/').pop()!;
    it(`runs ${name}`, () => {
      const { windows } = execute(source);
      expect(windows.length).toBeGreaterThan(0);
      const pic = countingPicture();
      for (const w of windows) w.draw(pic);
      expect(pic.count).toBeGreaterThan(0);
    });
  }
});

describe('language', () => {
  const run = (src: string) => execute(src).runner.execution.globals;

  it('computes with integer and real semantics', () => {
    const g = run('a,b:integer\nc:real\ns:string\na := 7 / 2\nb := 2 ^ 10\nc := 7 / 2.0\ns := "x" + c + a + wahr');
    expect(g.get('a')).toBe(3);
    expect(g.get('b')).toBe(1024);
    expect(g.get('c')).toBe(3.5);
    expect(g.get('s')).toBe('x3.53wahr');
  });

  it('truncates reals stored in integers and supports functions', () => {
    const g = run('i:integer\ni := 3.9\nj:integer\nj := round(2.5) + trunc(2.7)\nmethode quad(x:real):real\n ergebnis := x*x\n*methode\nr:real\nr := quad(3)');
    expect(g.get('i')).toBe(3);
    expect(g.get('j')).toBe(5);
    expect(g.get('r')).toBe(9);
  });

  it('runs loops and conditions', () => {
    const g = run('n,s:integer\nwiederhole solange n < 10\n n := n + 1\n wenn n > 5 dann s := s + n *wenn\n*wiederhole\nwiederhole\n n := n - 1\n*wiederhole solange n > 0');
    expect(g.get('s')).toBe(6 + 7 + 8 + 9 + 10);
    expect(g.get('n')).toBe(0);
  });

  it('supports user classes with inheritance', () => {
    const src = `
klasse Zaehler
  wert: integer
  methode erhoehe(n: integer)
    wert := wert + n
  *methode
  methode doppelt(): integer
    ergebnis := wert * 2
  *methode
*klasse
z: Zaehler
d: integer
z.erhoehe(5)
z.erhoehe(2)
d := z.doppelt()
`;
    const g = run(src);
    expect(g.get('d')).toBe(14);
  });

  it('reports German compile errors', () => {
    const r = compile('x := 5');
    expect(r.errors[0].message).toBe('Die Variable x existiert nicht.');
    expect(compile('k:Kreis\nk.fliegen()').errors[0].message).toContain('fliegen');
  });

  it('reports runtime errors with line', () => {
    const r = compile('a:integer\na := 0\na := 5 / a');
    const runner = new Runner(r.program!, { createWindow: () => new EosWindow() });
    runner.run(100);
    expect(runner.state).toBe('error');
    expect(runner.error?.pos?.line).toBe(3);
  });
});
