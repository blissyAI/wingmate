'use strict';

// Draws Wingmate's icons as PNGs with no dependencies:
//   assets/trayTemplate.png (+@2x)  menu-bar template icon
//   build/icon.png                  1024x1024 app icon
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = Array.from({ length: 256 }, (_, n) => {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5, size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const smooth = (d, edge) => Math.max(0, Math.min(1, edge - d + 0.5));

// Tray: a dot with two trailing "wing" dots, like the pointer companion.
function tray(x, y, s) {
  const u = s / 18;
  const dots = [
    [11.5, 7.5, 4.2],
    [6.2, 12.2, 2.3],
    [3.0, 15.0, 1.4],
  ];
  let a = 0;
  for (const [cx, cy, r] of dots) a = Math.max(a, smooth(Math.hypot(x - cx * u, y - cy * u), r * u));
  return [0, 0, 0, Math.round(a * 255)];
}

// App icon: dark rounded square with a glowing teal orb and trail.
function appIcon(x, y, s) {
  const u = s / 1024;
  const pad = 100 * u;
  const rad = 185 * u;
  const inX = Math.min(Math.max(x, pad + rad), s - pad - rad);
  const inY = Math.min(Math.max(y, pad + rad), s - pad - rad);
  const dSq = Math.hypot(x - inX, y - inY);
  const inside = smooth(dSq, rad);
  if (inside <= 0) return [0, 0, 0, 0];
  const t = y / s;
  let r = 20 + 10 * t;
  let g = 23 + 8 * t;
  let b = 38 + 14 * t;
  const orbs = [
    [600, 430, 150],
    [400, 640, 78],
    [282, 762, 46],
  ];
  for (const [cx, cy, rr] of orbs) {
    const d = Math.hypot(x - cx * u, y - cy * u);
    const glow = Math.exp(-Math.pow(d / (rr * u * 2.1), 2)) * 0.55;
    r += (63 - r) * glow;
    g += (208 - g) * glow;
    b += (192 - b) * glow;
    const core = smooth(d, rr * u);
    if (core > 0) {
      const hl = Math.max(0, 1 - Math.hypot(x - (cx - rr * 0.35) * u, y - (cy - rr * 0.4) * u) / (rr * u * 1.3));
      const cr = 63 + (255 - 63) * hl * 0.85;
      const cg = 208 + (255 - 208) * hl * 0.85;
      const cb = 192 + (255 - 192) * hl * 0.85;
      r = r * (1 - core) + cr * core;
      g = g * (1 - core) + cg * core;
      b = b * (1 - core) + cb * core;
    }
  }
  return [Math.round(r), Math.round(g), Math.round(b), Math.round(inside * 255)];
}

const root = path.join(__dirname, '..');
fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
fs.writeFileSync(path.join(root, 'assets', 'trayTemplate.png'), png(18, tray));
fs.writeFileSync(path.join(root, 'assets', 'trayTemplate@2x.png'), png(36, tray));
fs.writeFileSync(path.join(root, 'build', 'icon.png'), png(1024, appIcon));
console.log('icons written');
