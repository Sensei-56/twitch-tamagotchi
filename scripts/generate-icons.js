// Генератор иконок приложения без внешних зависимостей:
// build/icon.png (256x256), build/icon.ico (мультиразмерный), electron/tray.png (32x32).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');

function crc32(buf) {
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function makeCanvas(size) {
  return { size, data: new Float32Array(size * size * 4) };
}

function setPixel(c, x, y, r, g, b, a = 1) {
  if (x < 0 || y < 0 || x >= c.size || y >= c.size) return;
  const i = (y * c.size + x) * 4;
  const da = c.data[i + 3];
  const na = a + da * (1 - a);
  if (na <= 0) return;
  c.data[i] = (r * a + c.data[i] * da * (1 - a)) / na;
  c.data[i + 1] = (g * a + c.data[i + 1] * da * (1 - a)) / na;
  c.data[i + 2] = (b * a + c.data[i + 2] * da * (1 - a)) / na;
  c.data[i + 3] = na;
}

function roundRect(c, x0, y0, x1, y1, rad, colorFn) {
  const S = c.size;
  const px0 = x0 * S, py0 = y0 * S, px1 = x1 * S, py1 = y1 * S, pr = rad * S;
  for (let y = Math.floor(py0); y < Math.ceil(py1); y++) {
    for (let x = Math.floor(px0); x < Math.ceil(px1); x++) {
      const cx = Math.max(px0 + pr, Math.min(px1 - pr, x + 0.5));
      const cy = Math.max(py0 + pr, Math.min(py1 - pr, y + 0.5));
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= pr) {
        const col = colorFn((x - px0) / (px1 - px0), (y - py0) / (py1 - py0));
        setPixel(c, x, y, col[0], col[1], col[2], col[3] ?? 1);
      } else if (d <= pr + 1) {
        const col = colorFn((x - px0) / (px1 - px0), (y - py0) / (py1 - py0));
        setPixel(c, x, y, col[0], col[1], col[2], (pr + 1 - d) * (col[3] ?? 1));
      }
    }
  }
}

function ellipse(c, cx, cy, rx, ry, colorFn) {
  const S = c.size;
  const x0 = (cx - rx) * S, x1 = (cx + rx) * S, y0 = (cy - ry) * S, y1 = (cy + ry) * S;
  for (let y = Math.floor(y0) - 1; y <= Math.ceil(y1) + 1; y++) {
    for (let x = Math.floor(x0) - 1; x <= Math.ceil(x1) + 1; x++) {
      const nx = (x + 0.5 - cx * S) / (rx * S);
      const ny = (y + 0.5 - cy * S) / (ry * S);
      const d = Math.hypot(nx, ny);
      if (d <= 1) {
        const col = colorFn(nx, ny);
        setPixel(c, x, y, col[0], col[1], col[2], col[3] ?? 1);
      } else {
        const edgeW = 1.5 / (Math.min(rx, ry) * S);
        if (d <= 1 + edgeW) {
          const col = colorFn(nx, ny);
          setPixel(c, x, y, col[0], col[1], col[2], Math.min(1, (1 + edgeW - d) * Math.min(rx, ry) * S) * (col[3] ?? 1));
        }
      }
    }
  }
}

// Рисуем в 4x и уменьшаем для сглаживания
function renderIcon(size) {
  const SS = 4;
  const c = makeCanvas(size * SS);
  const S = size * SS;

  // Фон: скруглённый квадрат с фиолетовым градиентом
  roundRect(c, 0, 0, 1, 1, 0.22, (u, v) => {
    const t = Math.min(1, Math.max(0, (u + v) / 2));
    return [0.57 + (0.42 - 0.57) * t, 0.28 + (0.22 - 0.28) * t, 1.0 + (0.9 - 1.0) * t, 1];
  });

  // Ушки питомца
  ellipse(c, 0.32, 0.34, 0.11, 0.14, () => [0.99, 0.88, 0.72, 1]);
  ellipse(c, 0.68, 0.34, 0.11, 0.14, () => [0.99, 0.88, 0.72, 1]);
  ellipse(c, 0.32, 0.35, 0.06, 0.08, () => [1.0, 0.72, 0.78, 1]);
  ellipse(c, 0.68, 0.35, 0.06, 0.08, () => [1.0, 0.72, 0.78, 1]);

  // Голова и щёчки
  ellipse(c, 0.5, 0.56, 0.32, 0.29, () => [1.0, 0.93, 0.82, 1]);
  ellipse(c, 0.27, 0.64, 0.06, 0.04, () => [1.0, 0.62, 0.7, 0.65]);
  ellipse(c, 0.73, 0.64, 0.06, 0.04, () => [1.0, 0.62, 0.7, 0.65]);

  // Глазки и блики
  ellipse(c, 0.39, 0.53, 0.045, 0.06, () => [0.16, 0.12, 0.25, 1]);
  ellipse(c, 0.61, 0.53, 0.045, 0.06, () => [0.16, 0.12, 0.25, 1]);
  ellipse(c, 0.378, 0.51, 0.015, 0.02, () => [1, 1, 1, 1]);
  ellipse(c, 0.598, 0.51, 0.015, 0.02, () => [1, 1, 1, 1]);

  // Носик и ротик
  ellipse(c, 0.5, 0.615, 0.03, 0.022, () => [0.95, 0.5, 0.6, 1]);
  ellipse(c, 0.47, 0.66, 0.025, 0.018, () => [0.35, 0.22, 0.3, 1]);
  ellipse(c, 0.53, 0.66, 0.025, 0.018, () => [0.35, 0.22, 0.3, 1]);

  // Уменьшение SSxSS -> 1
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * S + (x * SS + dx)) * 4;
          const pa = c.data[i + 3];
          r += c.data[i] * pa;
          g += c.data[i + 1] * pa;
          b += c.data[i + 2] * pa;
          a += pa;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round((r / a) * 255);
        out[o + 1] = Math.round((g / a) * 255);
        out[o + 2] = Math.round((b / a) * 255);
        out[o + 3] = Math.round((a / (SS * SS)) * 255);
      }
    }
  }
  return out;
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + 16 * entries.length;
  const blobs = [];
  entries.forEach((e, idx) => {
    const o = idx * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
    blobs.push(e.png);
  });
  return Buffer.concat([header, dir, ...blobs]);
}

function main() {
  const buildDir = path.join(ROOT, 'build');
  const electronDir = path.join(ROOT, 'electron');
  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(electronDir, { recursive: true });

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const pngs = {};
  for (const s of sizes) {
    pngs[s] = encodePng(s, s, renderIcon(s));
    if (s === 256) fs.writeFileSync(path.join(buildDir, 'icon.png'), pngs[s]);
    if (s === 32) fs.writeFileSync(path.join(electronDir, 'tray.png'), pngs[s]);
  }
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco(sizes.map((s) => ({ size: s, png: pngs[s] }))));
  console.log('Иконки созданы: build/icon.png, build/icon.ico, electron/tray.png');
}

main();

