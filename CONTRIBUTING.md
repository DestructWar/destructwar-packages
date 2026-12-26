# Contributing

Node.js 22.12 or newer is required.

```bash
npm ci --ignore-scripts
npm run build
npm test
```

Tests run against the built files in `dist`, so build before testing.

- Add a test for every behavior change. For a bug, write the failing test first.
- Do not commit credentials, personal paths or generated archives.
- Describe user-visible changes in `CHANGELOG.md`.
