# Architecture

```
guard.ts     typed validation of variables
rules.ts     credential patterns and look-alike checks
scan.ts      matching, masking, fingerprints, ignore rules, file walking
git.ts       staged contents and the pre-commit hook
env-text.ts  .env reading and .env.example creation
diagnose.ts  project checks
cli.ts       command line tool
```

- **A secret leaves `scan.ts` only as a mask and a fingerprint**, so no caller can print it by accident.
- **Specific rules run before the generic one.** Text already matched is not reported twice.
- **Long lines are matched in overlapping 8 KiB pieces**, and patterns have bounded repeats, which keeps minified files from stalling a scan.
- **The staged scan reads git objects, not files on disk**, because the two can differ.
