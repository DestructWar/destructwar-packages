#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from './app.js';
import { runCli } from '@destructwar/discord-control';

process.exitCode = await runCli(app, path.join(path.dirname(fileURLToPath(import.meta.resolve('@destructwar/icons/package.json'))), 'assets/png'));
