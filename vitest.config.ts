import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // `vscode` is injected by the editor at runtime and has no npm package to
      // resolve, which is why the webview transport had no tests at all. The
      // stub covers only the values that code actually reaches for.
      vscode: fileURLToPath(
        new URL('./packages/extension/src/test-support/vscode-stub.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx'],
    environment: 'node',
    clearMocks: true,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['packages/*/src/**/*.test.ts', 'packages/ui/**'],
    },
  },
});
