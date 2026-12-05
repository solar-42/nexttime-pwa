// Uses the same cat artwork as AppHeader. Sharp is a development-only rasterizer.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
const source = await readFile(new URL('../src/memories/assets/cat.svg', import.meta.url), 'utf8');
const paths = source.match(/<path[^>]+\/>/g).join('\n');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" fill="#e5eee4"/><g transform="translate(102.4 102.4) scale(12.8)" fill="none" stroke="#243530" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
await writeFile(new URL('../public/icon.svg', import.meta.url), svg);
for (const [name, size] of [['icon-192',192],['icon-512',512],['icon-maskable-512',512],['apple-touch-icon',180]]) {
  await sharp(Buffer.from(svg)).resize(size,size).png().toFile(fileURLToPath(new URL(`../public/icons/${name}.png`,import.meta.url)));
}
console.log('Generated cat PWA icons (192, 512, maskable 512, Apple 180).');
