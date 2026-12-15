// Prints the engine version for single-file builds: the package version and a hash of the engine's source and config.
// The same code always gives the same version, so the release files stay reproducible (the deploy uses the git commit instead).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk('src');
walk('config');
const hash = createHash('sha256');
for (const f of files) hash.update(f + '\0').update(readFileSync(f)).update('\0');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
process.stdout.write(`${version}+${hash.digest('hex').slice(0, 12)}`);
