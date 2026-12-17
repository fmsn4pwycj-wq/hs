// Regenerates PNG icons from scripts/icon-src.svg (requires rsvg-convert, e.g. `brew install librsvg`).
import { execSync } from 'node:child_process';
const sizes = [[192, 'icon-192.png'], [512, 'icon-512.png'], [180, 'apple-touch-icon.png']];
for (const [s, n] of sizes) execSync(`rsvg-convert -w ${s} -h ${s} scripts/icon-src.svg -o public/icons/${n}`);
// Maskable: same art, it already has a full-bleed background and centred safe zone.
execSync('rsvg-convert -w 512 -h 512 scripts/icon-src.svg -o public/icons/icon-maskable-512.png');
console.log('icons generated');
