// A real worker process with commands that fail on purpose.
import { writeFileSync } from 'node:fs';
import { FatalError, runWorker } from '../../dist/esm/index.js';

runWorker(async (worker) => {
  const { config, handle = worker.handle, onStop = worker.onStop } = worker;
  if (config?.fatal) throw new FatalError('wrong configuration');
  if (config?.crashOnStart) throw new Error('crash on start');
  if (config?.slowStart) await new Promise((resolve) => { setTimeout(resolve, 60_000); });
  worker.report('servers', () => 3);
  handle('inspect', () => ({ name: worker.name, token: worker.token, config, env: Object.keys(process.env), argv: process.argv.slice(2), pid: process.pid }));
  handle('echo', (data) => data); handle('fail', () => { throw new RangeError('broken'); }); handle('crash', () => { setTimeout(() => { throw new Error('unexpected'); }, 5); return new Promise(() => {}); });
  handle('hang', () => { for (;;); }); handle('invalid', (count) => { for (let i = 0; i < count; i += 1) worker.countInvalidRequest(); });
  handle('wait', (ms, { signal }) => new Promise((resolve, reject) => { const timer = setTimeout(() => resolve(worker.name), ms); signal.addEventListener('abort', () => { clearTimeout(timer); worker.send('cancelled'); reject(signal.reason); }); }));
  handle('exit', () => { setTimeout(() => worker.stop(), 5); return true; });
  if (config?.special) handle('special', () => worker.name);
  worker.onMessage((data) => worker.send({ got: data }));
  onStop(async () => { if (config?.stubborn) await new Promise((resolve) => { setTimeout(resolve, 60_000); }); if (config?.file) writeFileSync(config.file, 'stopped cleanly'); });
});
