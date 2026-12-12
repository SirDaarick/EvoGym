import { describe, expect, it } from 'vitest';

// Raw sources of every module under src/ (keys look like '/src/domain/plans.ts').
const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

function specifiersOf(file: string): string[] {
  const source = sources[file] ?? '';
  return [...source.matchAll(SPECIFIER)].map(match => match[1]);
}

function dirOf(path: string): string { return path.slice(0, path.lastIndexOf('/')); }

/** Resolves relative and `@/` specifiers to a path relative to src/, or null for packages. */
function resolveSpecifier(file: string, specifier: string): string | null {
  let segments: string[];
  if (specifier.startsWith('@/')) segments = ['src', ...specifier.slice(2).split('/')];
  else if (specifier.startsWith('.')) segments = [...dirOf(file).split('/').filter(Boolean), ...specifier.split('/')];
  else return null;
  const out: string[] = [];
  for (const part of segments) {
    if (part === '..') out.pop();
    else if (part !== '.' && part !== '') out.push(part);
  }
  return out.slice(1).join('/');
}

const files = Object.keys(sources)
  .filter(file => !file.endsWith('.d.ts'))
  .map(file => ({ file, rel: file.replace(/^\/src\//, '') }));

function imports(file: string) {
  return specifiersOf(file)
    .map(specifier => ({ specifier, target: resolveSpecifier(file, specifier) }))
    .filter((item): item is { specifier: string; target: string } => item.target !== null);
}
const intoDemo = (target: string) => target === 'demo' || target.startsWith('demo/');

describe('architecture boundaries', () => {
  it('Rule A: demo mode is gone; nothing imports demo/', () => {
    const offenders = files
      .flatMap(({ rel, file }) => imports(file).filter(item => intoDemo(item.target)).map(item => `${rel} -> ${item.specifier}`));
    expect(offenders, `demo/ was removed; do not reintroduce it:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('Rule C: shared/formatters and domain stay pure (no features/ or api/ imports)', () => {
    const offenders = files
      .filter(({ rel }) => /^(shared\/formatters|domain)\//.test(rel))
      .flatMap(({ rel, file }) => imports(file)
        .filter(item => /^(features|api)(\/|$)/.test(item.target))
        .map(item => `${rel} -> ${item.specifier}`));
    expect(offenders, `Pure modules must not import features/ or api/:\n${offenders.join('\n')}`).toEqual([]);
  });
});
