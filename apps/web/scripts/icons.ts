// Draws every icon size from one source shape. Run with: npm run icons -w @elimuvex/web
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
const root = join(import.meta.dirname, '../public/icons'); mkdirSync(root, { recursive: true });
const svg = (radius: number, scale = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="${radius}" fill="#0C5A4B"/><g transform="translate(16 16) scale(${scale}) translate(-16 -16)"><path d="M24.5 7.6H8.2l4.9 8.4-4.9 8.4h16.3M13.1 16h9" fill="none" stroke="#fff" stroke-width="3.4"/><circle cx="25.2" cy="16" r="2" fill="#FFD84D"/></g></svg>`;
writeFileSync(join(root, 'icon.svg'), svg(7.5));
const png = (name: string, size: number, r: number, s?: number) => sharp(Buffer.from(svg(r, s)), { density: 72 * (size / 32) }).resize(size, size).png().toFile(join(root, name));
await Promise.all([png('icon-192.png', 192, 7.5), png('icon-512.png', 512, 7.5), png('maskable-512.png', 512, 0, 0.72), png('apple-touch-icon.png', 180, 0, 0.86), png('icon-1024.png', 1024, 0, 0.8)]);
console.log('icons written');
