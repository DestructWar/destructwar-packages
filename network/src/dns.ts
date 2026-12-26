import { Resolver, getServers } from 'node:dns/promises';
import { isIP } from 'node:net';
import { NetworkError, checkHost, checkNumber } from './errors.js';

export const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'CAA', 'SOA'] as const; export type RecordType = (typeof RECORD_TYPES)[number];
export interface DnsAnswer { server: string; record: RecordType; ms: number; /** `none`: the name exists without such a record. */ state: 'found' | 'none' | 'no-such-name' | 'refused' | 'timeout' | 'failed'; values: string[] }
export interface DnsReport { type: 'dns'; name: string; startedAt: string; answers: DnsAnswer[]; notes: string[] }
const text = (value: unknown): string => { if (typeof value === 'string') return value; if (Array.isArray(value)) return value.join(''); const entry = value as Record<string, unknown>; if ('exchange' in entry) return `${entry.priority} ${entry.exchange}`; if ('nsname' in entry) return `${entry.nsname} ${entry.hostmaster} serial ${entry.serial}`; return Object.entries(entry).map(([key, item]) => `${key}=${item}`).join(' '); };

/** Asks for the records of one name. `servers` compares several resolvers. They must be addresses, such as 1.1.1.1. */
export async function diagnoseDns(target: string, { servers, records = ['A', 'AAAA'], timeoutMs = 3000 }: { servers?: readonly string[]; records?: readonly RecordType[]; timeoutMs?: number } = {}): Promise<DnsReport> {
  const name = checkHost(target); if (isIP(name)) throw new NetworkError('INVALID_TARGET', 'Enter a name, not an address.'); checkNumber('timeoutMs', timeoutMs, 100, 30_000); if (servers && (servers.length > 5 || servers.some((server) => !isIP(server.replace(/^\[(.*)\](?::\d+)?$|^([\d.]+):\d+$/, '$1$2'))))) throw new NetworkError('INVALID_TARGET', 'Servers must be up to 5 addresses.'); for (const record of records) if (!RECORD_TYPES.includes(record)) throw new NetworkError('INVALID_TARGET', `Unknown record type "${record}".`);
  const startedAt = new Date().toISOString(); const answers: DnsAnswer[] = [];
  for (const server of servers ?? [undefined]) {
    const resolver = new Resolver({ timeout: timeoutMs, tries: 1 }); if (server) resolver.setServers([server]);
    for (const record of records) {
      const start = performance.now(); const done = (state: DnsAnswer['state'], values: string[] = []) => answers.push({ server: server ?? 'system', record, ms: Math.round((performance.now() - start) * 100) / 100, state, values });
      try { const found = await resolver.resolve(name, record) as unknown; done('found', [found].flat().map(text).sort()); } catch (error) { const { code } = error as { code?: string }; done(({ ENODATA: 'none', ENOTFOUND: 'no-such-name', EREFUSED: 'refused', ETIMEOUT: 'timeout' } as const)[code as 'ENODATA'] ?? 'failed'); }
    }
  }
  const notes: string[] = []; if (!servers && !getServers().length) notes.push('This system has no DNS server.');
  for (const record of records) { const states = answers.filter((answer) => answer.record === record); if (new Set(states.map(({ state }) => state)).size > 1) notes.push(`The servers do not agree about ${record}.`); else if (new Set(states.map(({ values }) => values.join())).size > 1) notes.push(`The servers give different ${record} records. Large services do this on purpose, by region.`); }
  if (answers.every(({ state }) => state === 'no-such-name')) notes.push('No server knows this name.'); if (answers.some(({ state }) => state === 'timeout')) notes.push('A server did not answer in time.'); return { type: 'dns', name, startedAt, answers, notes };
}
