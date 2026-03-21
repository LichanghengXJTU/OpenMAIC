import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PROJECT_ROOT = process.cwd();
const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.mjs', '.cjs'];

function resolveAliasTarget(specifier) {
  const barePath = path.join(PROJECT_ROOT, specifier.slice(2));
  const candidates = [
    ...EXTENSIONS.map((ext) => `${barePath}${ext}`),
    ...EXTENSIONS.map((ext) => path.join(barePath, `index${ext}`)),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }

  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const resolved = resolveAliasTarget(specifier);
    if (resolved) {
      return {
        url: resolved,
        shortCircuit: true,
      };
    }
  }

  return nextResolve(specifier, context);
}
