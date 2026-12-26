import { SecurityError, checkUrl, resolveInside, runProcess, safeFileName } from '@destructwar/security';

for (const url of ['https://example.com/song', 'http://127.0.0.1/admin', 'https://2130706433/']) {
  try {
    console.log('allowed', checkUrl(url).href);
  } catch (error) {
    if (!(error instanceof SecurityError)) throw error;
    console.log('refused', url, error.code);
  }
}
console.log(safeFileName('../../report:final.pdf'));
console.log(resolveInside('data', 'a/b.txt').endsWith('b.txt'));
const { stdout } = await runProcess(process.execPath, ['--eval', 'console.log("no shell")'], { allow: [process.execPath] });
console.log(stdout.toString().trim());
