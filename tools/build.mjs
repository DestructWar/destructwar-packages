// Builds dist/esm and dist/cjs for the package in the current folder.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const dist = path.resolve('dist');
const tsc = path.join(path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');
const write = (file, value) => writeFileSync(path.join(dist, file), `${JSON.stringify(value)}\n`);

rmSync(dist, { recursive: true, force: true });
for (const [name, type] of [['esm', 'module'], ['cjs', 'commonjs']]) {
  mkdirSync(path.join(dist, name), { recursive: true });
  write(`${name}/package.json`, { type, sideEffects: false });
}
// Commands are ESM only, so they are left out of the CommonJS build.
write('tsconfig.json', {
  extends: '../tsconfig.json',
  compilerOptions: { module: 'commonjs', moduleResolution: 'bundler', rootDir: '../src', outDir: 'cjs' },
  include: ['../src'],
  exclude: ['../src/cli.ts'],
});
const codes = await Promise.all(['tsconfig.json', 'dist/tsconfig.json'].map((project) => new Promise((resolve) => {
  spawn(process.execPath, [tsc, '-p', project], { stdio: 'inherit' }).on('close', (code) => resolve(code ?? 1));
})));
rmSync(path.join(dist, 'tsconfig.json'));
process.exitCode = codes.some(Boolean) ? 1 : 0;
