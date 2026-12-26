// Packs every package, inspects the archives and tests them in a clean project outside the workspace.
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { hostname, homedir, networkInterfaces, tmpdir, userInfo } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
// Every package of the workspace. Components V3 has its own checks.
const names = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).workspaces.filter((name) => /^[a-z-]+$/.test(name) && name !== 'discord-components-v3');
const folder = (name) => path.join(root, name);
// npm tells its scripts where it is. Without npm, the place on Windows is used.
const npmCli = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const run = (file, args, cwd, allowFailure = false) => new Promise((resolve, reject) => {
  execFile(file, args, { cwd, maxBuffer: 64e6, windowsHide: true }, (error, stdout, stderr) => {
    if (error && !allowFailure) reject(new Error(`${path.basename(file)} ${args.join(' ')}\n${stdout}\n${stderr}`));
    else resolve({ code: error?.code ?? 0, stdout, stderr });
  });
});
const npm = (args, cwd, allowFailure) => run(process.execPath, [npmCli, ...args], cwd, allowFailure);
const node = (args, cwd, allowFailure) => run(process.execPath, args, cwd, allowFailure);

const temporary = await mkdtemp(path.join(tmpdir(), 'dw-verify-'));
const report = { node: process.version, platform: process.platform, packages: {}, checks: {} };
const failures = [];
const check = async (name, task) => {
  const start = performance.now();
  try { report.checks[name] = (await task()) ?? 'passed'; } catch (error) { report.checks[name] = 'FAILED'; failures.push(`${name}: ${error.message}`); }
  console.log(`${report.checks[name] === 'FAILED' ? 'FAIL' : 'ok  '} ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
};

try {
  // Each package is built once its own packages are ready, because it reads their types.
  const builds = new Map();
  const build = (name) => { if (!builds.has(name)) builds.set(name, (async () => {
    const manifest = JSON.parse(await readFile(path.join(folder(name), 'package.json'), 'utf8'));
    await Promise.all(names.filter((other) => ({ ...manifest.dependencies, ...manifest.devDependencies })[`@destructwar/${other}`]).map(build));
    await node([path.join(root, 'tools/build.mjs')], folder(name));
  })()); return builds.get(name); };
  await Promise.all(names.map(build));
  const tarballs = Object.fromEntries(await Promise.all(names.map(async (name) => {
    const { stdout } = await npm(['pack', '--ignore-scripts', '--json', '--pack-destination', temporary], folder(name));
    const [info] = JSON.parse(stdout.slice(stdout.indexOf('[\n')));
    report.packages[name] = { version: info.version, packedBytes: info.size, unpackedBytes: info.unpackedSize, files: info.entryCount };
    return [name, path.join(temporary, info.filename)];
  })));

  const app = path.join(temporary, 'app');
  await mkdir(app);
  await writeFile(path.join(app, 'package.json'), JSON.stringify({ name: 'clean-project', private: true, type: 'module' }));
  await npm(['install', '--no-fund', '--no-audit', ...Object.values(tarballs), 'discord.js@14', 'typescript@~7.1.2', '@types/node@22', 'react@19', '@types/react@19', '@resvg/resvg-js@2'], app);
  const installed = path.join(app, 'node_modules', '@destructwar');
  const guard = path.join(installed, 'env-guard/dist/esm/cli.js');

  const files = async (name) => (await readdir(path.join(installed, name), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => path.relative(path.join(installed, name), path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  const entries = [];
  for (const name of names) {
    const manifest = JSON.parse(await readFile(path.join(installed, name, 'package.json'), 'utf8'));
    for (const key of Object.keys(manifest.exports)) if (!key.includes('*') && !key.endsWith('.json')) entries.push(path.posix.join(`@destructwar/${name}`, key));
  }
  entries.push('@destructwar/icons/category/music');

  const tsc = path.join(app, 'node_modules/typescript/bin/tsc');
  await copyFile(path.join(root, 'tools/consumer/types.ts'), path.join(app, 'types.mts'));
  await copyFile(path.join(root, 'tools/consumer/types.ts'), path.join(app, 'types.cts'));
  const strict = ['--noEmit', '--strict', '--types', 'node', '--lib', 'es2023,dom', '--target', 'es2023'];
  // Independent checks. Each writes only files of its own.
  await Promise.all([
    check('archives contain only intended files', async () => {
      for (const name of names) {
        const unexpected = (await files(name)).filter((file) => !/^(?:package\.json|README\.md|LICENSE|CHANGELOG\.md|SECURITY\.md|docs\/[a-z]+\.md|dist\/(?:esm|cjs)\/(?:package\.json|[a-z/-]+\.(?:js|d\.ts)))$/.test(file) && !(name === 'icons' && /^assets\/(?:svg|png)\/[a-z]+\/[a-z0-9-]+\.(?:svg|png)$/.test(file)));
        if (unexpected.length) throw new Error(`${name}: ${unexpected.join(', ')}`);
      }
    }),
    check('no secrets in packages or sources', async () => {
      for (const [cwd, target] of [[app, 'node_modules/@destructwar'], [root, '.']]) {
        const { code, stdout } = await node([guard, 'scan', ...(target === '.' ? ['.'] : names.map((name) => `${target}/${name}`))], cwd, true);
        if (code !== 0) throw new Error(stdout);
      }
    }),
    check('no personal information in packages or sources', async () => {
      const addresses = Object.values(networkInterfaces()).flat().filter((a) => !a.internal).map((a) => a.address);
      // The account and the computer of a CI service are not personal, and their names are ordinary words.
      const words = [...(process.env.CI ? [] : [userInfo().username, hostname()]), homedir(), homedir().replaceAll('\\', '/'), root, ...addresses].filter((word) => word.length > 3).map((word) => word.toLowerCase());
      const scan = async (base, list) => {
        for (const file of list) {
          const text = (await readFile(path.join(base, file), 'latin1')).toLowerCase();
          const found = words.findIndex((word) => text.includes(Buffer.from(word).toString('latin1')));
          if (found !== -1) throw new Error(`${file} contains item ${found} of the private list`);
        }
      };
      for (const name of names) await scan(path.join(installed, name), await files(name));
      const sources = (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(root, path.join(e.parentPath, e.name))).filter((file) => /playground[\\/]dist[\\/]/.test(file) || !/(?:^|[\\/])(?:node_modules|dist|assets|\.git)[\\/]/.test(file));
      await scan(root, sources);
    }),
    check('import works for every entry', async () => {
      await writeFile(path.join(app, 'esm.mjs'), entries.map((entry, i) => `import * as m${i} from '${entry}'; if (!Object.keys(m${i}).length) throw new Error('${entry} is empty');`).join('\n'));
      await node(['esm.mjs'], app);
    }),
    check('require works for every entry', async () => {
      await writeFile(path.join(app, 'cjs.cjs'), `${entries.map((entry) => `if (!Object.keys(require('${entry}')).length) throw new Error('${entry} is empty');`).join('\n')}\nconst { toPng } = require('@destructwar/icons/png');\ntoPng(require('@destructwar/icons').userIcon).then((png) => { if (png.length < 100) throw new Error('empty'); });`);
      await node(['--no-experimental-require-module', 'cjs.cjs'], app);
    }),
    check('types compile for import (nodenext)', async () => { await node([tsc, ...strict, '--module', 'nodenext', 'types.mts'], app); }),
    check('types compile for require (nodenext)', async () => { await node([tsc, ...strict, '--module', 'nodenext', 'types.cts'], app); }),
    check('types compile for bundlers', async () => { await node([tsc, ...strict, '--module', 'esnext', '--moduleResolution', 'bundler', 'types.mts'], app); }),
    ...names.map((name) => check(`example runs: ${name}`, async () => {
      await copyFile(path.join(folder(name), 'examples/basic.mjs'), path.join(app, `example-${name}.mjs`));
      if (!(await node([`example-${name}.mjs`], app)).stdout.trim()) throw new Error('no output');
    })),
    check('README code blocks have valid syntax', async () => {
      let count = 0;
      for (const name of names) for (const file of ['README.md', 'docs/api.md']) {
        for (const [, code] of (await readFile(path.join(folder(name), file), 'utf8')).matchAll(/```js\r?\n([\s\S]*?)```/g)) {
          const target = path.join(app, `snippet-${count++}.mjs`);
          await writeFile(target, code);
          await node(['--check', target], app);
        }
      }
      return `passed (${count} blocks)`;
    }),
    check('commands run from an installed copy', async () => {
      const work = path.join(temporary, 'cli');
      await mkdir(work);
      await writeFile(path.join(work, 'config.schema.json'), '{"version":1,"properties":{"name":{"type":"string","default":"x"}}}');
      await npm(['exec', '--no', '--prefix', app, '--', 'destructwar-config', 'init'], work);
      if ((await npm(['exec', '--no', '--prefix', app, '--', 'destructwar-config', 'get', 'name'], work)).stdout.trim() !== 'x') throw new Error('unexpected output');
      await npm(['exec', '--no', '--prefix', app, '--', 'destructwar-env-guard', 'scan'], work);
      // Every advertised command starts, and standalone bots create a complete folder.
      const bins = (await Promise.all(names.map(async (name) => Object.entries(JSON.parse(await readFile(path.join(installed, name, 'package.json'), 'utf8')).bin ?? {}).map(([bin, file]) => ({ name, bin, file }))))).flat();
      const count = bins.length;
      await Promise.all(bins.map(async ({ name, bin, file }) => {
        const command = (args, cwd) => node([path.join(installed, name, file), ...args], cwd, true);
        const help = await command(['--help'], work);
        if (help.code !== 0 || !help.stdout.includes(bin)) throw new Error(`${bin} --help: ${help.code} ${help.stderr}`);
        if (!/^ +init /m.test(help.stdout) || !/^ +start /m.test(help.stdout)) return;
        const bot = path.join(temporary, `bot-${name}`); await mkdir(bot);
        for (const [args, code] of [[['init'], 0], [['doctor'], 1], [['set', 'bot.token=test-value-only'], 0], [['doctor'], 0]]) {
          const result = await command(args, bot);
          if (result.code !== code) throw new Error(`${bin} ${args[0]}: ${result.code}\n${result.stdout}${result.stderr}`);
        }
      }));
      return `passed (${count} commands)`;
    }),
    check('dependency audit', async () => {
      const { stdout } = await npm(['audit', '--omit=dev', '--json'], app, true);
      const { vulnerabilities } = JSON.parse(stdout).metadata;
      if (vulnerabilities.total) throw new Error(JSON.stringify(vulnerabilities));
      return 'passed (0 known vulnerabilities)';
    }),
  ]);
} finally {
  await rm(temporary, { recursive: true, force: true, maxRetries: 5 });
}
report.passed = failures.length === 0;
await mkdir(path.join(root, 'reports'), { recursive: true });
await writeFile(path.join(root, 'reports/verification.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report.packages, null, 1));
for (const failure of failures) console.error(`\n${failure}`);
process.exitCode = failures.length ? 1 : 0;
