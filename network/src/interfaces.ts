import { networkInterfaces } from 'node:os';

export interface InterfaceInfo { name: string; family: 'IPv4' | 'IPv6'; kind: 'loopback' | 'link-local' | 'private' | 'public'; address: string; prefix: number | null }
export interface InterfaceReport { type: 'interfaces'; startedAt: string; interfaces: InterfaceInfo[]; notes: string[] }
const kindOf = (address: string, internal: boolean): InterfaceInfo['kind'] => (internal ? 'loopback' : /^(?:169\.254\.|fe[89ab][0-9a-f]:)/i.test(address) ? 'link-local' : /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd][0-9a-f]{2}:)/i.test(address) ? 'private' : 'public');
/** Hides the part of an address that identifies a computer or connection. */
export const maskAddress = (address: string): string => (address.includes(':') ? `${address.split(':')[0]}:…` : `${address.split('.')[0]}.x.x.x`);
/** The network connections of this computer. Addresses are hidden unless you ask for them, because reports are often shared. Hardware addresses are never included. */
export function listInterfaces({ showAddresses = false, source = networkInterfaces }: { showAddresses?: boolean; source?: typeof networkInterfaces } = {}): InterfaceReport {
  const interfaces = Object.entries(source()).flatMap(([name, entries = []]) => entries.map(({ address, family, internal, cidr }): InterfaceInfo => ({ name, family, kind: kindOf(address, internal), address: showAddresses || internal ? address : maskAddress(address), prefix: cidr ? Number(cidr.split('/')[1]) : null }))); const useful = interfaces.filter(({ kind }) => kind === 'private' || kind === 'public'); const notes: string[] = [];
  if (!useful.length) notes.push('No connection has a usable address.'); else if (!useful.some(({ family }) => family === 'IPv6')) notes.push('There is no IPv6 connection.'); return { type: 'interfaces', startedAt: new Date().toISOString(), interfaces, notes };
}
