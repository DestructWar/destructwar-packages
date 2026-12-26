// Which way to join texts is faster here? The numbers are measured when you run this.
import { Suite, printReport } from '@destructwar/benchmark';
import { Terminal } from '@destructwar/terminal';

const words = Array.from({ length: 200 }, (_, id) => `word${id}`);
const report = await new Suite({ warmupMs: 100, timeMs: 200 })
  .add('join', () => words.join(' '))
  .add('plus', () => { let text = ''; for (const word of words) text += `${word} `; return text.length; })
  .run();
printReport(new Terminal(), report);
