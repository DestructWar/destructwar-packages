import type { DnsReport } from './dns.js';
import type { HttpReport, SpeedReport } from './http.js';
import type { InterfaceReport } from './interfaces.js';
import type { LatencyReport } from './latency.js';
import type { StabilityReport } from './monitor.js';

export type Report = LatencyReport | StabilityReport | DnsReport | HttpReport | SpeedReport | InterfaceReport;
export const toJson = (report: Report | readonly Report[]): string => `${JSON.stringify(report, null, 2)}\n`;
const cell = (value: unknown): string => {
  if (value === null || value === undefined) return ''; if (typeof value === 'number') return String(value); let text = String(value);
  // A spreadsheet would run a text that starts like a formula, and DNS records or addresses come from strangers.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
/** The rows of a report, one line each. */
export function toCsv(report: Report): string {
  const rows: Record<string, unknown>[] = report.type === 'latency' || report.type === 'stability' ? report.samples.map(({ at, state, ms }) => ({ at, host: report.host, port: report.port, state, ms })) : report.type === 'dns' ? report.answers.map((answer) => ({ name: report.name, ...answer, values: answer.values.join('; ') })) : report.type === 'http' ? report.steps.map(({ tls, ...step }) => ({ ...step, tlsProtocol: tls?.protocol, certificateDaysLeft: tls?.daysLeft })) : report.type === 'interfaces' ? report.interfaces.map((entry) => ({ ...entry })) : [{ at: report.startedAt, url: report.url, direction: report.direction, bytes: report.bytes, durationMs: report.durationMs, megabitsPerSecond: report.megabitsPerSecond }];
  const columns = Object.keys(rows[0] ?? {}); return `${[columns, ...rows.map((row) => columns.map((column) => row[column]))].map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
