import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Content identity, including dirty sources and effective flags; never a reusable Git label. */
export function buildIdentity(root: string, env: Record<string, string>): string {
  const digest = createHash('sha256');
  const visit = (name: string) => {
    const file = join(root, name);
    if (!existsSync(file)) return;
    if (statSync(file).isDirectory()) {
      for (const child of readdirSync(file).sort()) visit(`${name}/${child}`);
    } else {
      const bytes = readFileSync(file);
      digest.update(`${name}\0${bytes.length}\0`).update(bytes);
    }
  };
  for (const input of ['src', 'public', 'build', 'index.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.app.json']) visit(input);
  digest.update(JSON.stringify(Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith('VITE_')).sort(([a], [b]) => a.localeCompare(b)))));
  return digest.digest('hex').slice(0, 32);
}
