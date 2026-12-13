// Generates the app icons and the link-preview image. No dependencies: shapes are drawn as
// signed distance fields and written as PNG with node:zlib.
//   node tools/make-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const GREEN = [15, 123, 97]; // #0f7b61, the app's accent
const WHITE = [255, 255, 255];
const PAPER = [8, 11, 10]; // #080b0a, the app's background
const INK = [230, 236, 233]; // #e6ece9, the app's text color

// ---------- PNG ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB, opaque (iOS wants opaque touch icons)
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- shapes (distance in pixels, negative inside) ----------

function segment(ax, ay, bx, by, r) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  return {
    box: [Math.min(ax, bx) - r - 1, Math.min(ay, by) - r - 1, Math.max(ax, bx) + r + 1, Math.max(ay, by) + r + 1],
    dist(x, y) {
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      return Math.hypot(x - ax - t * dx, y - ay - t * dy) - r;
    },
  };
}

function polyline(points, r) {
  return points.slice(1).map((p, i) => segment(points[i][0], points[i][1], p[0], p[1], r));
}

function roundRect(x0, y0, x1, y1, radius) {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const hx = (x1 - x0) / 2 - radius;
  const hy = (y1 - y0) / 2 - radius;
  return {
    box: [x0 - 1, y0 - 1, x1 + 1, y1 + 1],
    dist(x, y) {
      const qx = Math.abs(x - cx) - hx;
      const qy = Math.abs(y - cy) - hy;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    },
  };
}

// Layers are painted in order; each is a color and a union of shapes. Edges are anti-aliased
// from the distance at the pixel center.
function render(width, height, background, layers) {
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let [r, g, b] = background;
      for (const { color, shapes } of layers) {
        let d = Infinity;
        for (const s of shapes) {
          const [bx0, by0, bx1, by1] = s.box;
          if (px < bx0 || px > bx1 || py < by0 || py > by1) continue;
          d = Math.min(d, s.dist(px, py));
        }
        const a = Math.max(0, Math.min(1, 0.5 - d));
        if (a > 0) {
          r += (color[0] - r) * a;
          g += (color[1] - g) * a;
          b += (color[2] - b) * a;
        }
      }
      const i = (y * width + x) * 3;
      rgb[i] = Math.round(r);
      rgb[i + 1] = Math.round(g);
      rgb[i + 2] = Math.round(b);
    }
  }
  return encodePng(width, height, rgb);
}

// The mark: an equals sign. Centered at (cx, cy), total width w.
function equalsSign(cx, cy, w) {
  const r = w * 0.12;
  const half = w / 2 - r;
  const gap = w * 0.23;
  return [
    segment(cx - half, cy - gap, cx + half, cy - gap, r),
    segment(cx - half, cy + gap, cx + half, cy + gap, r),
  ];
}

// Full-bleed square, mark well inside the maskable safe zone (a circle of 40% radius).
function icon(size) {
  return render(size, size, GREEN, [{ color: WHITE, shapes: equalsSign(size / 2, size / 2, size * 0.5) }]);
}

// ---------- wordmark "EVENS" as strokes ----------

function letter(ch, x, y, h, r) {
  const w = { E: 0.56, V: 0.74, N: 0.68, S: 0.58 }[ch] * h;
  const top = y;
  const bottom = y + h;
  const shapes = [];
  if (ch === "E") {
    shapes.push(...polyline([[x + w, top], [x, top], [x, bottom], [x + w, bottom]], r));
    shapes.push(segment(x, y + h / 2, x + w * 0.85, y + h / 2, r));
  } else if (ch === "V") {
    shapes.push(...polyline([[x, top], [x + w / 2, bottom], [x + w, top]], r));
  } else if (ch === "N") {
    shapes.push(...polyline([[x, bottom], [x, top], [x + w, bottom], [x + w, top]], r));
  } else if (ch === "S") {
    // Two stacked half-ellipses: the upper one turns left, the lower one turns right.
    const rx = w / 2;
    const ry = h / 4;
    const cx = x + w / 2;
    const points = [];
    for (let a = -25; a >= -270; a -= 7.5) {
      const t = (a * Math.PI) / 180;
      points.push([cx + rx * Math.cos(t), y + ry + ry * Math.sin(t)]);
    }
    for (let a = -90; a <= 155; a += 7.5) {
      const t = (a * Math.PI) / 180;
      points.push([cx + rx * Math.cos(t), y + 3 * ry + ry * Math.sin(t)]);
    }
    shapes.push(...polyline(points, r));
  }
  return { shapes, width: w };
}

function wordmark(text, x, y, h) {
  const r = h * 0.075;
  const shapes = [];
  for (const ch of text) {
    const l = letter(ch, x, y, h, r);
    shapes.push(...l.shapes);
    x += l.width + h * 0.3;
  }
  return shapes;
}

function ogImage() {
  const W = 1200;
  const H = 630;
  const tile = 280;
  const gap = 80;
  const textH = 140;
  const textW = (0.56 + 0.74 + 0.56 + 0.68 + 0.58 + 4 * 0.3) * textH;
  const tx = (W - (tile + gap + textW)) / 2;
  const ty = (H - tile) / 2;
  return render(W, H, PAPER, [
    { color: GREEN, shapes: [roundRect(tx, ty, tx + tile, ty + tile, 62)] },
    { color: WHITE, shapes: equalsSign(tx + tile / 2, ty + tile / 2, tile * 0.5) },
    { color: INK, shapes: wordmark("EVENS", tx + tile + gap, (H - textH) / 2, textH) },
  ]);
}

// ---------- write ----------

function write(path, data) {
  const full = join(ROOT, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, data);
  console.log(`${path}  ${data.length} bytes`);
}

for (const size of [180, 192, 512]) write(`assets/icons/icon-${size}.png`, icon(size));
write("assets/og.png", ogImage());
