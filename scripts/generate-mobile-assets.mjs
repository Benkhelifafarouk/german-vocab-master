/**
 * Generates the mobile brand assets:
 *  - assets/logo.png — transparent white mark for @capacitor/assets (adaptive
 *    icon layers + splash screens)
 *  - android/app/src/main/res/mipmap-*\/ic_launcher.png and ic_launcher_round.png
 *    — full-colour legacy launcher icons (Android < 8 and launcher shortcuts)
 *
 * Usage (after `npx @capacitor/assets generate --android ...`):
 *
 *   node scripts/generate-mobile-assets.mjs
 *
 * The generated files are committed.
 */
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, writeFileSync } from 'node:fs';

const GRAD = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c6dfc"/><stop offset="1" stop-color="#4f46e5"/></linearGradient></defs>`;

const MARK = `
  <path d="M128 128 h256 a48 48 0 0 1 48 48 v120 a48 48 0 0 1 -48 48 H236 l-72 64 v-64 h-36 a48 48 0 0 1 -48 -48 V176 a48 48 0 0 1 48 -48 Z" fill="#ffffff"/>
  <circle cx="212" cy="212" r="22" fill="#4f46e5"/>
  <circle cx="300" cy="212" r="22" fill="#4f46e5"/>
  <rect x="176" y="266" width="160" height="30" rx="15" fill="#c7d2fe"/>`;

const wrap = (inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${GRAD}${inner}</svg>`;

// Transparent mark for adaptive-icon foreground / splash generation.
const logo = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><g transform="translate(256 256) scale(0.86) translate(-256 -256)">${MARK}</g></svg>`;

// Full-colour legacy icons.
const rounded = wrap(
  `<rect width="512" height="512" rx="116" fill="url(#g)"/><g transform="translate(256 256) scale(0.80) translate(-256 -256)">${MARK}</g>`,
);
const circle = wrap(
  `<circle cx="256" cy="256" r="256" fill="url(#g)"/><g transform="translate(256 256) scale(0.78) translate(-256 -256)">${MARK}</g>`,
);

function png(svg, size) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } })
    .render()
    .asPng();
}

mkdirSync('assets', { recursive: true });
writeFileSync('assets/logo.png', png(logo, 1024));
console.log('wrote assets/logo.png (1024x1024)');

const DENSITIES = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
];

for (const [density, size] of DENSITIES) {
  const dir = `android/app/src/main/res/mipmap-${density}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/ic_launcher.png`, png(rounded, size));
  writeFileSync(`${dir}/ic_launcher_round.png`, png(circle, size));
  console.log(`wrote ${dir}/ic_launcher{,_round}.png (${size}px)`);
}
