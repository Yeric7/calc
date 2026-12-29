// TypeScript → dist/: the program for Node, and the canvas for the browser. No bundler.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
rmSync(at('dist'), { recursive: true, force: true });
for (const project of ['tsconfig.build.json', 'src/canvas/tsconfig.json']) {
  const args = [at('node_modules/typescript/bin/tsc'), '-p', at(project)];
  const { status } = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (status) process.exit(status);
}
for (const file of ['index.html', 'style.css']) {
  copyFileSync(at(`src/canvas/${file}`), at(`dist/canvas/${file}`));
}
chmodSync(at('dist/cli.js'), 0o755);
