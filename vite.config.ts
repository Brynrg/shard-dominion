import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** public/art holds editing masters: PNGs and per-sheet JSON sidecars. The game loads
 *  only their derived forms (scripts/art-gen/build_webp.py: WebP + one sprites.json), so
 *  a master is dropped from the build whenever its derived WebP exists. */
function dropArtMasters(): Plugin {
  return {
    name: 'drop-art-masters',
    apply: 'build',
    closeBundle() {
      const art = path.resolve('dist/art');
      if (!fs.existsSync(art)) return;
      for (const entry of fs.readdirSync(art, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.(png|json)$/.test(entry.name)) continue;
        const file = path.join(entry.parentPath, entry.name);
        if (fs.existsSync(file.replace(/\.(png|json)$/, '.webp'))) fs.rmSync(file);
      }
    },
  };
}

// base:'./' keeps the build mount-location independent (deploy contract).
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2022' },
  plugins: [dropArtMasters()],
});
