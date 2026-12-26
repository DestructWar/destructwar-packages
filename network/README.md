# @destructwar/network

Network diagnostics for Node.js and the command line: latency, jitter, loss, DNS, web requests, stability and speed.

- Measures with normal TCP connections, so it needs no administrator rights
- Says how sure a result is: loss comes with a 95% range
- Reports as objects, JSON or CSV
- Built to be polite: one host at a time, with a pause between attempts

## Install

```bash
npm install @destructwar/network
```

## Use

```js
import { diagnoseDns, measureLatency, testHttp, toCsv } from '@destructwar/network';

const report = await measureLatency('example.com', { count: 10 });
console.log(report.latency?.median, report.jitterMs, report.loss);
console.log(toCsv(report));

console.log(await testHttp('https://example.com'));
console.log(await diagnoseDns('example.com', { servers: ['1.1.1.1', '9.9.9.9'] }));
```

On the command line:

```bash
npx destructwar-network ping example.com
npx destructwar-network monitor example.com --minutes 60 --csv --out result.csv
npx destructwar-network dns example.com --server 1.1.1.1 --server 9.9.9.9
npx destructwar-network http https://example.com
npx destructwar-network interfaces
```

All functions and options: [API](docs/api.md).

## Rules for use

Measure only hosts you own or may test. The shortest pause is 200 ms, ranges of addresses are refused, and there is no port scan. The speed test has no default server: name an address whose owner allows it.

## Known limitations

- This is not ICMP ping. The time is that of a TCP connection, and a firewall can treat the two differently.
- Loss is the share of connections without an answer. The system repeats lost packets by itself, so short losses appear as slow answers instead.
- One connection measures the speed. A fast line can carry more with several.
- Tested against servers on the same computer, not across the internet.

## License

[MIT](LICENSE)
