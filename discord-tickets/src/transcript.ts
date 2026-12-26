import { gunzipSync, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { Message, TextChannel } from 'discord.js';

const compress = promisify(gzip);
const escape = (text: unknown) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const stamp = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ');
/** Text of a message, including text inside Components V2. */
function contentOf(message: Message): string {
  const texts = [message.content]; type Node = { type?: number; content?: string; components?: Node[] };
  const visit = (nodes: Node[] = []) => { for (const node of nodes) { if (node.type === 10 && node.content) texts.push(node.content); visit(node.components); } };
  visit(message.components.map((component) => component.toJSON() as Node));
  return texts.filter(Boolean).join('\n');
}

export interface Transcript { html: Buffer; messages: number; complete: boolean }
/** A compressed page without scripts. Everything members wrote is escaped, and attachments are links that load nothing by themselves. */
export async function createTranscript(channel: TextChannel, title: string, limit = 5000): Promise<Transcript> {
  const messages: Message[] = []; let before: string | undefined; let complete = false;
  while (messages.length < limit) {
    const batch = await channel.messages.fetch({ limit: 100, cache: false, ...(before && { before }) });
    messages.push(...batch.values());
    if (batch.size < 100) { complete = true; break; }
    before = batch.lastKey();
  }
  messages.length = Math.min(messages.length, limit); messages.reverse();
  const rows = messages.map((message) => {
    const files = [...message.attachments.values()].map(({ url, name }) => `<li><a href="${escape(url)}" rel="noreferrer noopener">${escape(name)}</a></li>`).join('');
    return `<article><header><b>${escape(message.author.username)}</b> <small>${message.author.id} · ${stamp(message.createdTimestamp)} UTC${message.editedTimestamp ? ' · edited' : ''}</small></header><p dir="auto">${escape(contentOf(message))}</p>${files && `<ul>${files}</ul>`}</article>`;
  });
  const style = 'body{margin:0 auto;padding:32px 20px;max-width:760px;background:#080808;color:#e8e8e8;font:15px/1.6 system-ui,sans-serif}h1{font-size:20px}article{padding:12px 0;border-top:1px solid #242424}small{color:#a0a0a0}p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}a{color:#fff}';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(title)}</title><style>${style}</style></head><body><h1>${escape(title)}</h1><p>${messages.length} messages${complete ? '' : `. Only the newest ${limit} are included`}</p>${rows.join('\n')}</body></html>`;
  return { html: await compress(html), messages: messages.length, complete };
}
export const readTranscript = (html: Buffer): Buffer => gunzipSync(html);
