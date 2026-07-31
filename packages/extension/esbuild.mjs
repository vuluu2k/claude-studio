/**
 * Extension host bundle.
 *
 * Bundling (rather than shipping node_modules) is what makes pnpm's symlinked,
 * non-hoisted store safe to package into a .vsix: every workspace dependency is
 * inlined, so the published extension has no runtime resolution to do.
 */

import { build, context } from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const options = {
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.cjs',
  bundle: true,
  // VS Code loads the extension host entry point with `require`.
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  // Provided by the runtime, never bundled.
  external: ['vscode'],
  sourcemap: production ? false : 'inline',
  minify: production,
  logLevel: 'info',
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
