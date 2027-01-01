/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */

/**
 * Generates every launcher asset for Vocab Deck from one master image in a
 * single pass — no iterative rasterizer debugging.
 *
 * Outputs:
 *   - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher.png          (legacy square-ish)
 *   - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_round.png    (legacy round)
 *   - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_foreground.png  (adaptive fg)
 *   - mipmap-{m,h,xh,xxh,xxxh}dpi/ic_launcher_background.png  (adaptive bg)
 *   - mipmap-anydpi-v26/ic_launcher.xml + ic_launcher_round.xml (adaptive)
 *   - mipmap-anydpi-v26/ic_launcher_monochrome.xml             (themed icons)
 *   - drawable-v24/ic_launcher_foreground.xml (vector fallback)
 *
 * The master image is a rounded-square app icon: a dark navy rounded square
 * holding a blue card behind a white "VOCAB DECK" card with a gold star.
 *
 * For adaptive icons the *background* layer is the flat navy field and the
 * *foreground* layer is the card artwork, both scaled so the visible content
 * sits inside the 66% safe zone. The monochrome layer is a solid silhouette
 * of the artwork for Android 13+ themed icons.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
const MASTER =
  process.argv[3] ??
  path.join(
    process.env.USERPROFILE ?? '',
    'Downloads',
    'Gemini_Generated_Image_00550c82688226ae.jpeg',
  );

const RES = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');

/** The navy that frames the master artwork. */
const NAVY = '#16224a';

const DENSITIES = [
  ['mdpi', 48],
  ['hdpi', 72],
  ['xhdpi', 96],
  ['xxhdpi', 144],
  ['xxxhdpi', 192],
];

/** Adaptive-icon foreground/background are 108dp with a 72dp safe zone. */
const ADAPTIVE_SIZE = 108;
const ADAPTIVE_PX = {
  mdpi: 108,
  hdpi: 162,
  xhdpi: 216,
  xxhdpi: 324,
  xxxhdpi: 432,
};

/**
 * Extract the rounded-square artwork from the master JPEG.
 *
 * The master is 2048x2048 with a white page around a rounded square that
 * spans roughly 205..1842. We crop to that square, then build an alpha mask
 * that rounds the corners so the legacy icons and the adaptive background
 * share one geometry.
 */
async function loadArtwork() {
  const meta = await sharp(MASTER).metadata();
  const width = meta.width ?? 2048;
  const height = meta.height ?? 2048;

  // Locate the dark rounded square by scanning for the first dark pixel from
  // the centre outwards on each axis.
  const { data, info } = await sharp(MASTER)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const channels = info.channels;
  const at = (x, y) => {
    const i = (y * info.width + x) * channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const isDark = (x, y) => {
    const [r, g, b] = at(x, y);
    return r + g + b < 400;
  };

  const midY = Math.floor(height / 2);
  const midX = Math.floor(width / 2);
  let left = midX;
  while (left > 0 && isDark(left, midY)) left -= 1;
  left += 1;
  let right = midX;
  while (right < width - 1 && isDark(right, midY)) right += 1;
  right -= 1;
  let top = midY;
  while (top > 0 && isDark(midX, top)) top -= 1;
  top += 1;
  let bottom = midY;
  while (bottom < height - 1 && isDark(midX, bottom)) bottom += 1;
  bottom -= 1;

  const side = Math.min(right - left, bottom - top);
  const square = await sharp(MASTER)
    .extract({ left, top, width: side, height: side })
    .resize(1024, 1024, { fit: 'fill' })
    .png()
    .toBuffer();

  // Round the corners with a superellipse-ish radius (~22% of the side, which
  // matches the master's own corner radius).
  const radius = Math.round(1024 * 0.222);
  const svgMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
      <rect x="0" y="0" width="1024" height="1024" rx="${radius}" ry="${radius}" fill="#fff"/>
    </svg>`,
  );
  const mask = await sharp(svgMask).png().toBuffer();

  const rounded = await sharp(square)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  return { rounded, radiusRatio: radius / 1024 };
}

/** Wrap raw PNG bytes into an SVG image element (for resvg). */
async function pngDataUri(buffer) {
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

/**
 * The adaptive foreground: the artwork scaled into the 66% safe zone of a
 * 108x108 canvas. The dark rounded square itself is *not* part of the
 * foreground — the background layer provides that field — so the foreground
 * is the blue/white card artwork only.
 */
async function buildForeground(artworkBuffer) {
  const canvas = ADAPTIVE_SIZE * 4; // 432, plenty of resolution
  // Safe zone: content must fit inside the middle 66% => scale the artwork
  // to 72/108 of the canvas, centred.
  const inner = Math.round((canvas * 72) / 108);
  const scaled = await sharp(artworkBuffer)
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const offset = Math.round((canvas - inner) / 2);
  return sharp({
    create: {
      width: canvas,
      height: canvas,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: scaled, left: offset, top: offset }])
    .png()
    .toBuffer();
}

/** Flat navy background for the adaptive icon. */
async function buildBackground(size) {
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: NAVY,
    },
  })
    .png()
    .toBuffer();
}

/** Solid silhouette of the artwork for Android 13 themed (monochrome) icons. */
async function buildMonochrome(artworkBuffer) {
  const canvas = ADAPTIVE_SIZE * 4;
  const inner = Math.round((canvas * 72) / 108);
  const scaled = await sharp(artworkBuffer)
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .linear(1, -128) // push luminance down so the artwork becomes a silhouette
    .png()
    .toBuffer();
  const offset = Math.round((canvas - inner) / 2);
  return sharp({
    create: {
      width: canvas,
      height: canvas,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: scaled, left: offset, top: offset }])
    .png()
    .toBuffer();
}

/** Legacy icon: the full artwork, optionally clipped to a circle. */
async function buildLegacy(artworkBuffer, size, round) {
  const inner = round ? size : size;
  let pipeline = sharp(artworkBuffer).resize(inner, inner, { fit: 'fill' });
  if (round) {
    const circle = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
        <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/>
      </svg>`,
    );
    const mask = await sharp(circle).png().toBuffer();
    pipeline = sharp(await pipeline.png().toBuffer()).composite([
      { input: mask, blend: 'dest-in' },
    ]);
  }
  return pipeline.png().toBuffer();
}

async function main() {
  console.log(`master: ${MASTER}`);
  const { rounded, radiusRatio } = await loadArtwork();
  console.log(`artwork extracted (corner radius ratio ${radiusRatio.toFixed(3)})`);

  const foregroundFull = await buildForeground(rounded);
  const monochromeFull = await buildMonochrome(rounded);

  for (const [density, size] of DENSITIES) {
    const dir = path.join(RES, `mipmap-${density}`);
    mkdirSync(dir, { recursive: true });

    await writeFileSync(
      path.join(dir, 'ic_launcher.png'),
      await buildLegacy(rounded, size, false),
    );
    await writeFileSync(
      path.join(dir, 'ic_launcher_round.png'),
      await buildLegacy(rounded, size, true),
    );
    await writeFileSync(
      path.join(dir, 'ic_launcher_foreground.png'),
      await sharp(foregroundFull)
        .resize(ADAPTIVE_PX[density], ADAPTIVE_PX[density], { fit: 'fill' })
        .png()
        .toBuffer(),
    );
    await writeFileSync(
      path.join(dir, 'ic_launcher_background.png'),
      await buildBackground(ADAPTIVE_PX[density]),
    );
    console.log(`wrote mipmap-${density} (legacy ${size}px, adaptive ${ADAPTIVE_PX[density]}px)`);
  }

  // Adaptive icon descriptors (API 26+).
  const anydpi = path.join(RES, 'mipmap-anydpi-v26');
  mkdirSync(anydpi, { recursive: true });
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background>
        <inset android:drawable="@mipmap/ic_launcher_background" android:inset="0%" />
    </background>
    <foreground>
        <inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="0%" />
    </foreground>
    <monochrome>
        <inset android:drawable="@mipmap/ic_launcher_monochrome" android:inset="0%" />
    </monochrome>
</adaptive-icon>
`;
  writeFileSync(path.join(anydpi, 'ic_launcher.xml'), adaptive, 'utf8');
  writeFileSync(path.join(anydpi, 'ic_launcher_round.xml'), adaptive, 'utf8');
  writeFileSync(path.join(anydpi, 'ic_launcher_monochrome.xml'), adaptive, 'utf8');
  console.log('wrote mipmap-anydpi-v26 adaptive descriptors');

  // The monochrome layer itself.
  for (const [density] of DENSITIES) {
    const dir = path.join(RES, `mipmap-${density}`);
    await writeFileSync(
      path.join(dir, 'ic_launcher_monochrome.png'),
      await sharp(monochromeFull)
        .resize(ADAPTIVE_PX[density], ADAPTIVE_PX[density], { fit: 'fill' })
        .png()
        .toBuffer(),
    );
  }
  console.log('wrote monochrome layers');

  // Vector fallback for pre-26 launchers that prefer the XML drawable.
  const drawableV24 = path.join(RES, 'drawable-v24');
  mkdirSync(drawableV24, { recursive: true });
  writeFileSync(
    path.join(drawableV24, 'ic_launcher_foreground.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path
        android:fillColor="#2F8FE8"
        android:pathData="M30,26 L74,20 A5,5 0 0,1 79,25 L85,66 A5,5 0 0,1 80,71 L36,77 A5,5 0 0,1 31,72 L25,31 A5,5 0 0,1 30,26 Z" />
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M38,32 L78,36 A5,5 0 0,1 83,41 L77,76 A5,5 0 0,1 72,80 L32,74 A5,5 0 0,1 28,69 L34,37 A5,5 0 0,1 38,32 Z" />
    <path
        android:fillColor="#F2B33D"
        android:pathData="M44,44 L46,50 L52,50 L47,54 L49,60 L44,56 L39,60 L41,54 L36,50 L42,50 Z" />
</vector>
`,
    'utf8',
  );
  console.log('wrote drawable-v24/ic_launcher_foreground.xml');

  // Keep the existing background colour resource in sync with the artwork.
  writeFileSync(
    path.join(RES, 'values', 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${NAVY}</color>
</resources>
`,
    'utf8',
  );
  console.log(`wrote values/ic_launcher_background.xml (${NAVY})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
