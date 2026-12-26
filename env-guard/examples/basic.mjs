import { EnvGuardError, guardEnv, scanText } from '@destructwar/env-guard';

try {
  guardEnv({ OWNER_ID: { type: 'snowflake' }, PORT: { type: 'port', default: 3000 } }, { OWNER_ID: 'abc' });
} catch (error) {
  if (!(error instanceof EnvGuardError)) throw error;
  console.log(error.message);
}

// Built at run time so this file does not contain anything shaped like a key.
const sample = ['ghp', 'Ab1'.repeat(12)].join('_');
console.log(scanText(`const key = "${sample}"`, 'example.js'));
