// The shipped art is derived (scripts/art-gen/build_webp.py). If someone imports new art
// and forgets to rebuild, the game silently falls back to procedural sprites: fail here.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const art = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/art');
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

describe('derived art', () => {
  it('every PNG master has a WebP sibling', () => {
    const missing = walk(art).filter(f => f.endsWith('.png') && !fs.existsSync(f.replace(/\.png$/, '.webp')));
    expect(missing).toEqual([]);
  });

  it('sprites.json covers the manifest and carries no chroma key (it is baked out)', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(art, 'manifest.json'), 'utf8')) as { sheets: string[] };
    const sprites = JSON.parse(fs.readFileSync(path.join(art, 'sprites.json'), 'utf8')) as Record<string, { chromaKey?: string }>;
    expect(Object.keys(sprites).sort()).toEqual([...manifest.sheets].sort());
    expect(Object.values(sprites).filter(m => m.chromaKey)).toEqual([]);
  });

  it('the shipped set stays small enough to stream', () => {
    const bytes = walk(art).filter(f => f.endsWith('.webp')).reduce((n, f) => n + fs.statSync(f).size, 0);
    expect(bytes / 1048576).toBeLessThan(12);
  });
});
