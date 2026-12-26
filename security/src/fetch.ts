import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { promisify } from 'node:util';
import { isPublicAddress } from './address.js';
import { SecurityError } from './errors.js';
import { checkUrl, type UrlPolicy } from './url.js';

export type Resolver = (host: string) => Promise<LookupAddress[]>;

export interface FetchPolicy extends UrlPolicy {
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  maxRedirects?: number;
  /** Limit for the response body after it is received. Defaults to 5 MiB. */
  maxBytes?: number;
  /** Limit for the whole operation, including redirects. Defaults to 15 seconds. */
  timeoutMs?: number;
  /** Allowed media types such as `application/json` or `image/*`. */
  contentTypes?: readonly string[];
  signal?: AbortSignal;
  /** Replaces DNS lookups, for tests or a custom DNS client. Results are still checked. */
  resolver?: Resolver;
}

export interface SafeResponse { url: string; status: number; headers: Record<string, string>; contentType: string; body: Buffer }

const systemResolver: Resolver = (host) => promisify(dnsLookup)(host, { all: true, verbatim: true });
const FORBIDDEN_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'upgrade', 'proxy-authorization', 'te', 'trailer', 'accept-encoding', 'expect', 'keep-alive']);
const CREDENTIAL_HEADERS = /^(?:authorization|cookie|x-.*(?:key|token|auth).*)$/;

/**
 * Requests a URL while preventing access to internal networks. Every resolved address must be public,
 * and the connection goes to the exact address that was checked, so a second DNS answer cannot redirect it.
 */
export async function safeFetch(input: string | URL, policy: FetchPolicy = {}): Promise<SafeResponse> {
  const { maxRedirects = 3, maxBytes = 5 * 1024 * 1024, timeoutMs = 15_000, resolver = systemResolver } = policy;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = policy.signal ? AbortSignal.any([policy.signal, timeout]) : timeout;
  let headers = Object.fromEntries(Object.entries(policy.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  for (const name of Object.keys(headers)) if (FORBIDDEN_HEADERS.has(name)) throw new SecurityError('HEADER_BLOCKED', `The ${name} header cannot be set.`);
  let method = policy.method ?? 'GET';
  let body = policy.body;
  let url = checkUrl(input, policy);

  try {
    for (let redirects = 0; ; redirects++) {
      const addresses = await abortable(resolveHost(url, resolver), signal);
      const response = await request(url, addresses, { method, headers, body, signal });
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        response.destroy();
        if (redirects >= maxRedirects) throw new SecurityError('TOO_MANY_REDIRECTS', 'The URL redirected too many times.');
        if (!URL.canParse(location, url.href)) throw new SecurityError('URL_INVALID', 'The redirect target is not valid.');
        const next = checkUrl(new URL(location, url), policy);
        if (url.protocol === 'https:' && next.protocol === 'http:') throw new SecurityError('INSECURE_REDIRECT', 'A redirect from https to http was refused.');
        if (next.origin !== url.origin) headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !CREDENTIAL_HEADERS.test(name)));
        if (method === 'POST' && status < 307) { method = 'GET'; body = undefined; headers = Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'content-type')); }
        else if (body !== undefined && next.origin !== url.origin) throw new SecurityError('INSECURE_REDIRECT', 'A redirect tried to send the request body to another site.');
        url = next;
        continue;
      }
      const contentType = (response.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
      if (policy.contentTypes && !policy.contentTypes.some((type) => (type.endsWith('/*') ? contentType.startsWith(type.slice(0, -1)) : contentType === type))) {
        response.destroy();
        throw new SecurityError('CONTENT_TYPE', 'The response type is not allowed.');
      }
      return {
        url: url.href, status, contentType, body: await readBody(response, maxBytes, signal),
        headers: Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value ?? ''])),
      };
    }
  } catch (error) {
    if (timeout.aborted && !(error instanceof SecurityError)) throw new SecurityError('TIMEOUT', 'The request took too long.', { cause: error });
    throw error;
  }
}

async function resolveHost(url: URL, resolver: Resolver): Promise<LookupAddress[]> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] : await resolver(host);
  if (!addresses.length) throw new SecurityError('DNS_EMPTY', 'The host has no address.');
  // One internal address among public ones is enough to refuse the host.
  if (!addresses.every(({ address }) => isPublicAddress(address))) throw new SecurityError('ADDRESS_BLOCKED', 'This host points to an address that is not on the public internet.');
  return addresses.map(({ address }) => ({ address, family: isIP(address) }));
}

interface RequestInput { method: string; headers: Record<string, string>; body: string | Uint8Array | undefined; signal: AbortSignal }

function request(url: URL, addresses: LookupAddress[], { method, headers, body, signal }: RequestInput): Promise<http.IncomingMessage> {
  const pinned: LookupFunction = (_host, options, callback) => {
    if (options.all) (callback as unknown as (error: null, all: LookupAddress[]) => void)(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    // agent: false opens a new connection, so a pooled socket to another address is never reused.
    const outgoing = client.request(url, { method, headers: { 'user-agent': 'Mozilla/5.0 (compatible)', ...headers, 'accept-encoding': 'identity' }, lookup: pinned, agent: false, signal, maxHeaderSize: 16_384 }, resolve);
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

function readBody(response: http.IncomingMessage, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stop = (error: unknown) => { response.destroy(); reject(error); };
    if (Number(response.headers['content-length']) > maxBytes) { stop(new SecurityError('TOO_LARGE', 'The response is too large.')); return; }
    signal.addEventListener('abort', () => stop(signal.reason), { once: true });
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) stop(new SecurityError('TOO_LARGE', 'The response is too large.'));
      else chunks.push(chunk);
    });
    response.on('end', () => resolve(Buffer.concat(chunks)));
    response.on('error', reject);
    response.on('close', () => reject(new SecurityError('INCOMPLETE', 'The connection closed before the response was complete.')));
  });
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
