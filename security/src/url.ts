import { isIP } from 'node:net';
import { isPublicAddress } from './address.js';
import { SecurityError } from './errors.js';

export interface UrlPolicy {
  /** Defaults to https only. */
  protocols?: readonly ('https:' | 'http:')[];
  /** Exact host names, or `*.example.com` for subdomains. When omitted, any public host is allowed. */
  allowHosts?: readonly string[];
  /** Defaults to the standard port of the protocol. */
  ports?: readonly number[];
  maxLength?: number;
}

export function hostMatches(host: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    const rule = pattern.toLowerCase();
    return rule.startsWith('*.') ? host.endsWith(rule.slice(1)) && host.length > rule.length - 1 : host === rule;
  });
}

/** Checks a URL without any network access. Use `safeFetch` to also check the addresses it resolves to. */
export function checkUrl(input: string | URL, policy: UrlPolicy = {}): URL {
  const text = String(input);
  if (text.length > (policy.maxLength ?? 2048)) throw new SecurityError('URL_TOO_LONG', 'The URL is too long.');
  if (/[\u0000-\u0020\u007f\\]/.test(text)) throw new SecurityError('URL_INVALID', 'The URL contains characters that are not allowed.');
  if (!URL.canParse(text)) throw new SecurityError('URL_INVALID', 'The URL is not valid.');
  const url = new URL(text);
  if (!(policy.protocols ?? ['https:']).includes(url.protocol as 'https:')) throw new SecurityError('URL_PROTOCOL', 'This URL protocol is not allowed.');
  if (url.username || url.password) throw new SecurityError('URL_CREDENTIALS', 'URLs with a user name or password are not allowed.');
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  if (!(policy.ports ?? [url.protocol === 'https:' ? 443 : 80]).includes(port)) throw new SecurityError('URL_PORT', 'This port is not allowed.');
  // The URL parser has already turned forms like 0x7f.1 and 2130706433 into a plain IPv4 address.
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) throw new SecurityError('URL_INVALID', 'The URL has no host.');
  if (isIP(host) && !isPublicAddress(host)) throw new SecurityError('ADDRESS_BLOCKED', 'This address is not on the public internet.');
  if (!isIP(host) && (!host.includes('.') || /\.(?:localhost|local|internal|home|lan|corp|test|invalid|arpa|onion)$/.test(host))) throw new SecurityError('ADDRESS_BLOCKED', 'This host is not on the public internet.');
  if (policy.allowHosts && !hostMatches(host, policy.allowHosts)) throw new SecurityError('HOST_NOT_ALLOWED', 'This host is not on the allowlist.');
  return url;
}
