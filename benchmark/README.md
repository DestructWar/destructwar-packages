# @destructwar/benchmark

Measures the time, memory and throughput of JavaScript, and tells you when a change made it slower.

- Measures benchmarks in turns and in several processes, so one slow moment does not decide the result
- Shows how sure a number is, not only the number
- Calls something slower only when size, statistics and all processes agree
- Works in CI: exit code 2 for a regression

## Install

```bash
npm install --save-dev @destructwar/benchmark
```

## Use

Create `parse.bench.mjs`:

```js
import { Suite } from '@destructwar/benchmark';

const text = JSON.stringify({ list: Array.from({ length: 100 }, (_, id) => ({ id })) });
export default new Suite()
  .add('JSON.parse', () => JSON.parse(text), { amount: { value: text.length, unit: 'bytes' } })
  .add('structuredClone', (data) => structuredClone(data), { setup: () => JSON.parse(text) });
```

```bash
npx destructwar-benchmark parse.bench.mjs --save baseline.json
# change your code, then:
npx destructwar-benchmark parse.bench.mjs --compare baseline.json
```

Without the command: `const report = await suite.run()`. More: [API](docs/api.md).

## Reading the result

- `time` is the median for one operation, and `95% range` is where the true median probably lies.
- `memory` is what one operation requests. A warning appears when it keeps memory after a clean-up.
- `unclear` means: a difference was seen, but it is not proven. Measure again with more `--runs`.

## Known limitations

- Compare only results from the same computer. The report contains the time of a fixed piece of work and warns when it is very different.
- Shared CI machines are noisy. Use a higher `--threshold` there, such as 20.
- Small pieces of code can run faster or slower inside a real program than alone.
- Work in other threads and child processes counts for time, not for memory.

## License

[MIT](LICENSE)
