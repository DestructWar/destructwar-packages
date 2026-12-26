export { guardEnv, EnvGuardError, type EnvRule, type EnvProblem, type GuardedEnv } from './guard.js';
export { scanText, scanPaths, IgnoreList, maskSecret, fingerprint, type Finding, type ScanOptions, type ScanReport } from './scan.js';
export { RULES, type SecretRule } from './rules.js';
export { scanStaged, installHook } from './git.js';
export { createExample, readEnvEntries, type EnvEntry } from './env-text.js';
export { diagnose, type Diagnosis } from './diagnose.js';
