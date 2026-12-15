import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The public site imports its page, and the paste build its schema, as text, as Wrangler and esbuild do.
  plugins: [{ name: 'html-as-text', transform: (code, id) => (id.endsWith('.html') || id.endsWith('.sql') ? `export default ${JSON.stringify(code)};` : undefined) }],
  test: { include: ['tests/**/*.test.ts'], environment: 'node', setupFiles: ['tests/setup.ts'] }
});
