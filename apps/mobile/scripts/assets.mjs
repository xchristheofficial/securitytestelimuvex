// Draws every launcher icon and launch image from the same mark as the web app. Run with: npm run assets -w @elimuvex/mobile
import { join } from 'node:path';
import sharp from 'sharp';
const here = join(import.meta.dirname, '..'), res = join(here, 'android/app/src/main/res'), ios = join(here, 'ios/App/App/Assets.xcassets');
const mark = (scale) => `<g transform="translate(16 16) scale(${scale}) translate(-16.7 -16)"><path d="M24.5 7.6H8.2l4.9 8.4-4.9 8.4h16.3M13.1 16h9" fill="none" stroke="#fff" stroke-width="3.4"/><circle cx="25.2" cy="16" r="2" fill="#FFD84D"/></g>`;
const svg = (radius, scale, ground = true) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${ground ? `<rect width="32" height="32" rx="${radius}" fill="#0C5A4B"/>` : ''}${mark(scale)}</svg>`);
const draw = (to, size, source, opaque) => { const i = sharp(source, { density: 72 * (size / 32) }).resize(size, size); return (opaque ? i.flatten({ background: '#0C5A4B' }) : i).png({ compressionLevel: 9 }).toFile(to); };
const jobs = [];
for (const [d, x] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const dir = join(res, `mipmap-${d}`);
  jobs.push(draw(join(dir, 'ic_launcher.png'), 48 * x, svg(7.5, 1)), draw(join(dir, 'ic_launcher_round.png'), 48 * x, svg(16, 0.72)),
    // Launchers crop the foreground to the middle two thirds, so the mark is drawn inside that.
    draw(join(dir, 'ic_launcher_foreground.png'), 108 * x, svg(0, 0.56, false)));
}
jobs.push(draw(join(ios, 'AppIcon.appiconset/AppIcon-512@2x.png'), 1024, svg(0, 0.8), true));
for (const n of ['', '-1', '-2']) jobs.push(draw(join(ios, `Splash.imageset/splash-2732x2732${n}.png`), 2732, svg(0, 0.2), true));
await Promise.all(jobs);
console.log(`${jobs.length} images written`);
