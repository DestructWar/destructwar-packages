import { consoleTransport, createLogger, prettyFormat, withContext } from '@destructwar/logger';

const log = createLogger({ name: 'example', transports: [consoleTransport({ format: prettyFormat() })] });
log.info('Track started', { title: 'Example', seconds: 290, password: 'never shown' });
withContext({ guild: '123' }, () => log.child({ name: 'queue' }).warn('Queue is almost full', { size: 95 }));
log.error('Playback failed', new Error('Voice connection lost', { cause: new Error('Socket closed') }));
await log.close();
