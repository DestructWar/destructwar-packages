# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

No library makes an application secure by itself. This is what each guard covers.

| Guard | Protects against | Does not cover |
| --- | --- | --- |
| `safeFetch` | Requests to internal networks, DNS rebinding, unsafe redirects, oversized or endless responses | What the remote site returns. HTTP proxies are not used. |
| `checkUrl` | Unsafe protocols, ports, credentials and hosts in a URL | DNS. A name can still point to an internal address, so use `safeFetch` to connect. |
| `resolveInside`, `resolveInsideReal` | Path traversal, device names, links that leave a folder | Another program that swaps a folder for a link after the check |
| `runProcess` | Shell injection, programs outside the allowlist, endless or noisy programs | What an allowed program does with its arguments. Use `untrustedArgument` for outside values. |
| `checkFile` | A file whose contents do not match its claimed type | Malware, and files that are valid in two formats |
| `inspectZip` | Unsafe paths, links, overlapping entries, declared zip bombs | An archive that lies about sizes. The extractor must stop at `bytes`. ZIP64 and TAR are refused. |
| `RateLimiter`, `IncidentMonitor` | Repeated requests in one process | Several processes or servers. Counts are kept in memory. |
| `AuditLog` | Undetected edits, removals and reordering | Removal of the newest records, unless you store the last sequence number elsewhere |
| `redactSecrets` | Known credential formats in text | Unknown formats |
