// Measures a server that this example starts itself, so it needs no internet.
import { createServer } from 'node:http';
import { measureLatency, testHttp } from '@destructwar/network';

const server = createServer((_request, response) => response.end('Hello')); await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); }); const { port } = server.address();
const { latency, loss } = await measureLatency('127.0.0.1', { port, count: 3, intervalMs: 200 }); console.log(`Median ${latency.median} ms, lost ${loss.percent}% (up to ${loss.high}% is possible with 3 attempts)`);
const { steps: [step] } = await testHttp(`http://127.0.0.1:${port}/`); console.log(`Status ${step.status} after ${step.totalMs} ms`); server.close();
