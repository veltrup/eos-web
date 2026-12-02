// German error messages, taken from the original EOS resource bundle.
import errorProperties from '../data/lang/error_de.properties?raw';
import type { Pos } from './ast';

const messages = new Map<string, string>();
for (const raw of errorProperties.split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq < 0) continue;
  messages.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim().replace(/\\n/g, '\n'));
}

/** Formats a message like java.text.MessageFormat with {0}, {1}, ... placeholders. */
export function msg(key: string, ...args: unknown[]): string {
  const template = messages.get(key) ?? key;
  return template.replace(/\{(\d+)\}/g, (_, n: string) => String(args[Number(n)] ?? ''));
}

export class EosError extends Error {
  constructor(
    message: string,
    public readonly pos: Pos | null,
    public readonly kind: 'syntax' | 'compile' | 'runtime' = 'compile',
  ) {
    super(message);
  }
}
