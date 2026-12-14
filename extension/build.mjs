// Builds the unpacked extension into dist/ (load that folder in Chrome).
//   node build.mjs           build once
//   node build.mjs --watch   rebuild on change
// The form engine is bundled straight from ../backend so the website and the
// extension never drift apart; the mapper's dictionary and resolvers are
// swapped for the extension's versions (which add GitHub, education, …).
import * as esbuild from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, 'src');
const dist = path.join(here, 'dist');
const watch = process.argv.includes('--watch');

const engineSwap = {
  name: 'job-maxxxing-engine',
  setup(build) {
    build.onResolve({ filter: /^\.\/(fieldDictionary|profileResolvers)$/ }, (args) => {
      if (path.basename(args.importer) !== 'fieldMapper.js') return undefined;
      const file = args.path.endsWith('fieldDictionary') ? 'dictionary.js' : 'resolvers.js';
      return { path: path.join(src, 'engine', file) };
    });
  },
};

const common = {
  bundle: true,
  target: ['chrome116'],
  legalComments: 'none',
  logLevel: 'warning',
  plugins: [engineSwap],
  define: { 'process.env.NODE_ENV': '"production"' },
};

const browserBuilds = [
  { entryPoints: [path.join(src, 'background.js')], outfile: path.join(dist, 'background.js'), format: 'iife' },
  { entryPoints: [path.join(src, 'content', 'index.js')], outfile: path.join(dist, 'content.js'), format: 'iife' },
  { entryPoints: [path.join(src, 'popup', 'popup.js')], outfile: path.join(dist, 'popup', 'popup.js'), format: 'iife' },
  { entryPoints: [path.join(src, 'options', 'options.js')], outfile: path.join(dist, 'options', 'options.js'), format: 'iife' },
];
// The same engine for the Node tests.
const testBuild = { entryPoints: [path.join(src, 'engine', 'testEntry.js')], outfile: path.join(here, 'build', 'engine.cjs'), format: 'cjs', platform: 'node', target: ['node18'] };

async function copyStatic() {
  await mkdir(path.join(dist, 'popup'), { recursive: true });
  await mkdir(path.join(dist, 'options'), { recursive: true });
  await mkdir(path.join(dist, 'content'), { recursive: true });
  await cp(path.join(src, 'manifest.json'), path.join(dist, 'manifest.json'));
  await cp(path.join(src, 'icons'), path.join(dist, 'icons'), { recursive: true });
  await cp(path.join(src, 'content', 'marks.css'), path.join(dist, 'content', 'marks.css'));
  for (const f of ['popup.html', 'popup.css']) await cp(path.join(src, 'popup', f), path.join(dist, 'popup', f));
  for (const f of ['options.html', 'options.css']) await cp(path.join(src, 'options', f), path.join(dist, 'options', f));
}

if (watch) {
  await copyStatic();
  for (const b of [...browserBuilds, testBuild]) {
    const ctx = await esbuild.context({ ...common, ...b });
    await ctx.watch();
  }
  console.log('Watching… (static files are copied once; rerun after editing html/css/manifest)');
} else {
  await rm(dist, { recursive: true, force: true });
  await copyStatic();
  await Promise.all([...browserBuilds, testBuild].map((b) => esbuild.build({ ...common, ...b })));
  console.log(`Built ${path.relative(process.cwd(), dist) || 'dist'} — load it in chrome://extensions (Developer mode → Load unpacked).`);
}
