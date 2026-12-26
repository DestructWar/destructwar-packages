// Writes the files every package shares, and adds it to the workspace: node tools/new-package.mjs <name> <definition.json>
// Definition: { description, keywords, dependencies, peerDependencies, devDependencies, bin, sideFiles }. Existing files other than package.json are kept.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const [name, file] = process.argv.slice(2); const definition = JSON.parse(readFileSync(file, 'utf8')); const folder = path.join(root, name);
for (const sub of ['src', 'tests', 'docs', 'examples']) mkdirSync(path.join(folder, sub), { recursive: true });
const { devDependencies, ...rest } = JSON.parse(readFileSync(path.join(root, 'logger/package.json'), 'utf8'));
const manifest = { ...rest, name: `@destructwar/${name}`, description: definition.description, keywords: definition.keywords, ...(definition.bin && { bin: { [definition.bin]: 'dist/esm/cli.js' } }) };
manifest.files = [...rest.files, ...(definition.sideFiles ?? [])];
if (definition.dependencies) manifest.dependencies = definition.dependencies;
manifest.devDependencies = { ...devDependencies, ...definition.devDependencies };
if (definition.peerDependencies) manifest.peerDependencies = definition.peerDependencies;
if (definition.peerDependenciesMeta) manifest.peerDependenciesMeta = definition.peerDependenciesMeta;
writeFileSync(path.join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
for (const shared of ['LICENSE', 'CHANGELOG.md', 'tsconfig.json']) if (!existsSync(path.join(folder, shared))) copyFileSync(path.join(root, 'logger', shared), path.join(folder, shared));
const workspace = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!workspace.workspaces.includes(name)) { workspace.workspaces.push(name); writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(workspace, null, 2)}\n`); }
console.log(`${name}: ready`);
