import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Everything (scripts, styles, examples, help, images) is inlined into one
// index.html, so the app also runs straight from the file system without a server.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: {
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
