'use strict';
/*
 * DK-7 core: document-photo restoration as pure pixel math.
 * Works in Node and in the browser (window.DK7). No dependencies.
 *
 * Images are plain objects: { width, height, data } where data is a
 * Uint8ClampedArray of RGBA bytes, row-major — the same shape as the
 * browser's ImageData, so the studio can pass canvas pixels straight in.
 * Grayscale planes are { width, height, data: Uint8ClampedArray } with
 * one byte per pixel.
 */

function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

function assertImage(img) {
  if (!img || !Number.isInteger(img.width) || !Number.isInteger(img.height) ||
      img.width < 1 || img.height < 1 || !img.data ||
      img.data.length < img.width * img.height * 4) {
    throw new Error('expected an image { width, height, data: RGBA bytes }');
  }
}

/** RGBA -> grayscale plane (Rec. 601 luma). */
function toGray(img) {
  assertImage(img);
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = Math.round(0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]);
  }
  return { width, height, data: out };
}

/** Grayscale plane -> RGBA image. */
function grayToImage(gray) {
  const { width, height, data } = gray;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    out[j] = data[i]; out[j + 1] = data[i]; out[j + 2] = data[i]; out[j + 3] = 255;
  }
  return { width, height, data: out };
}

/** Summed-area table, (width+1) x (height+1), Float64 to stay exact. */
function integral(gray) {
  const { width, height, data } = gray;
  const stride = width + 1;
  const table = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const src = y * width;
    const dst = (y + 1) * stride;
    const above = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += data[src + x];
      table[dst + x + 1] = table[above + x + 1] + rowSum;
    }
  }
  return table;
}

function windowSum(table, width, x0, y0, x1, y1) {
  const stride = width + 1;
  return table[(y1 + 1) * stride + x1 + 1] - table[y0 * stride + x1 + 1] -
         table[(y1 + 1) * stride + x0] + table[y0 * stride + x0];
}

/** Box blur with edge clamping, O(1) per pixel via the integral image. */
function boxBlur(gray, radius) {
  const { width, height } = gray;
  const r = Math.max(1, Math.round(radius));
  const table = integral(gray);
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      out[y * width + x] = Math.round(windowSum(table, width, x0, y0, x1, y1) / area);
    }
  }
  return { width, height, data: out };
}

/**
 * Flatten uneven lighting: estimate the paper background with a wide blur
 * and divide it out, so shadows and gradients become uniform white while
 * ink stays dark. `strength` 0..1 blends towards the untouched gray.
 */
function flattenIllumination(gray, options) {
  const opts = options || {};
  const radius = opts.radius || Math.max(12, Math.round(Math.min(gray.width, gray.height) / 8));
  const strength = opts.strength === undefined ? 1 : Math.min(1, Math.max(0, opts.strength));
  const bg = boxBlur(gray, radius);
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) {
    const flat = clamp255((gray.data[i] / Math.max(1, bg.data[i])) * 255);
    out[i] = Math.round(gray.data[i] * (1 - strength) + flat * strength);
  }
  return { width: gray.width, height: gray.height, data: out };
}

/** Classic Otsu threshold. Returns { threshold, plane } (ink = 0). */
function otsu(gray) {
  const hist = new Float64Array(256);
  for (const v of gray.data) hist[v]++;
  const total = gray.data.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, weightB = 0, best = -1, threshold = 127;
  for (let t = 0; t < 256; t++) {
    weightB += hist[t];
    if (weightB === 0) continue;
    const weightF = total - weightB;
    if (weightF === 0) break;
    sumB += t * hist[t];
    const meanB = sumB / weightB;
    const meanF = (sum - sumB) / weightF;
    const between = weightB * weightF * (meanB - meanF) * (meanB - meanF);
    if (between > best) { best = between; threshold = t; }
  }
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) out[i] = gray.data[i] <= threshold ? 0 : 255;
  return { threshold, plane: { width: gray.width, height: gray.height, data: out } };
}

/**
 * Adaptive threshold: a pixel is ink when it is `offset` darker than the
 * mean of its neighbourhood. Survives lighting that Otsu cannot.
 */
function adaptiveThreshold(gray, options) {
  const opts = options || {};
  const radius = opts.radius || Math.max(8, Math.round(Math.min(gray.width, gray.height) / 24));
  const offset = opts.offset === undefined ? 12 : opts.offset;
  const { width, height, data } = gray;
  const table = integral(gray);
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const mean = windowSum(table, width, x0, y0, x1, y1) / area;
      out[y * width + x] = data[y * width + x] < mean - offset ? 0 : 255;
    }
  }
  return { width, height, data: out };
}

/** Remove isolated ink specks (dust, sensor noise) from a binary plane. */
function despeckle(binary, minNeighbours) {
  const need = minNeighbours === undefined ? 2 : minNeighbours;
  const { width, height, data } = binary;
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] !== 0) continue;
      let neighbours = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (data[ny * width + nx] === 0) neighbours++;
        }
      }
      if (neighbours < need) out[y * width + x] = 255;
    }
  }
  return { width, height, data: out };
}

/** Stretch contrast between two percentiles (defaults 1% / 99%). */
function contrastStretch(gray, lowPct, highPct) {
  const hist = new Float64Array(256);
  for (const v of gray.data) hist[v]++;
  const total = gray.data.length;
  const pick = (pct) => {
    if (pct <= 0) { for (let i = 0; i < 256; i++) if (hist[i] > 0) return i; return 0; }
    if (pct >= 1) { for (let i = 255; i >= 0; i--) if (hist[i] > 0) return i; return 255; }
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= total * pct) return i; }
    return 255;
  };
  const lo = pick(lowPct === undefined ? 0.01 : lowPct);
  const hi = pick(highPct === undefined ? 0.99 : highPct);
  if (hi <= lo) return { width: gray.width, height: gray.height, data: new Uint8ClampedArray(gray.data) };
  const out = new Uint8ClampedArray(gray.data.length);
  for (let i = 0; i < out.length; i++) out[i] = clamp255(((gray.data[i] - lo) / (hi - lo)) * 255);
  return { width: gray.width, height: gray.height, data: out };
}

/**
 * Bounding box of the ink, or null when the page is blank. Rows/columns
 * need a few ink pixels to count, so a stray speck at the edge cannot
 * hold the crop open.
 */
function inkBounds(binary, margin) {
  const { width, height, data } = binary;
  const rowInk = new Int32Array(height);
  const colInk = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] < 128) { rowInk[y]++; colInk[x]++; }
    }
  }
  const rowNeed = Math.max(1, Math.round(width * 0.002));
  const colNeed = Math.max(1, Math.round(height * 0.002));
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) if (rowInk[y] >= rowNeed) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  for (let x = 0; x < width; x++) if (colInk[x] >= colNeed) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
  if (maxX < 0 || maxY < 0) return null;
  const m = margin || 0;
  return {
    x: Math.max(0, minX - m), y: Math.max(0, minY - m),
    width: Math.min(width, maxX + m + 1) - Math.max(0, minX - m),
    height: Math.min(height, maxY + m + 1) - Math.max(0, minY - m),
  };
}

function cropGray(gray, box) {
  const out = new Uint8ClampedArray(box.width * box.height);
  for (let y = 0; y < box.height; y++) {
    const src = (box.y + y) * gray.width + box.x;
    out.set(gray.data.subarray(src, src + box.width), y * box.width);
  }
  return { width: box.width, height: box.height, data: out };
}

/**
 * Estimate page skew in degrees by projection profile: the angle whose
 * row histogram of ink is most concentrated (largest sum of squares) is
 * the angle at which text lines line up. Coarse-to-fine search.
 */
function estimateSkew(binary, options) {
  const opts = options || {};
  const maxAngle = opts.maxAngle || 6;
  const { width, height, data } = binary;
  // Collect ink, then thin by list position — never by a 2-D grid, whose
  // lattice aliases with the row histogram and fakes a peak at 0 degrees.
  let points = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x] < 128) points.push([x - width / 2, y - height / 2]);
    }
  }
  if (points.length > 40000) {
    const stride = points.length / 40000;
    const thinned = [];
    for (let i = 0; i < points.length; i += stride) thinned.push(points[Math.floor(i)]);
    points = thinned;
  }
  if (points.length < 50) return { angle: 0, confidence: 0, inkPoints: points.length };
  const score = (deg) => {
    const rad = (deg * Math.PI) / 180;
    const sin = Math.sin(rad), cos = Math.cos(rad);
    const rows = new Map();
    for (const [x, y] of points) {
      const row = Math.round(-x * sin + y * cos);
      rows.set(row, (rows.get(row) || 0) + 1);
    }
    let total = 0;
    for (const count of rows.values()) total += count * count;
    return total;
  };
  let bestAngle = 0, bestScore = score(0);
  for (let a = -maxAngle; a <= maxAngle; a += 0.5) {
    const s = score(a);
    if (s > bestScore) { bestScore = s; bestAngle = a; }
  }
  for (let a = bestAngle - 0.5; a <= bestAngle + 0.5; a += 0.1) {
    const s = score(a);
    if (s > bestScore) { bestScore = s; bestAngle = a; }
  }
  const flat = score(0);
  const confidence = flat > 0 ? Math.min(1, Math.max(0, (bestScore / flat - 1) * 4)) : 0;
  // bestAngle is the skew present in the page; callers rotate by
  // -angle to straighten it.
  return { angle: Math.round(bestAngle * 10) / 10, confidence, inkPoints: points.length };
}

/** Rotate a grayscale plane by degrees (positive = clockwise), white fill. */
function rotateGray(gray, degrees) {
  const { width, height, data } = gray;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const newWidth = Math.max(1, Math.round(Math.abs(width * cos) + Math.abs(height * sin)));
  const newHeight = Math.max(1, Math.round(Math.abs(width * sin) + Math.abs(height * cos)));
  const out = new Uint8ClampedArray(newWidth * newHeight).fill(255);
  const cx = width / 2, cy = height / 2, ncx = newWidth / 2, ncy = newHeight / 2;
  for (let y = 0; y < newHeight; y++) {
    for (let x = 0; x < newWidth; x++) {
      const dx = x - ncx, dy = y - ncy;
      const sx = dx * cos + dy * sin + cx;
      const sy = -dx * sin + dy * cos + cy;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      if (x0 < -1 || y0 < -1 || x0 >= width || y0 >= height) continue;
      const fx = sx - x0, fy = sy - y0;
      const sample = (xx, yy) =>
        (xx < 0 || yy < 0 || xx >= width || yy >= height) ? 255 : data[yy * width + xx];
      out[y * newWidth + x] = Math.round(
        sample(x0, y0) * (1 - fx) * (1 - fy) + sample(x0 + 1, y0) * fx * (1 - fy) +
        sample(x0, y0 + 1) * (1 - fx) * fy + sample(x0 + 1, y0 + 1) * fx * fy);
    }
  }
  return { width: newWidth, height: newHeight, data: out };
}

/** Quality report for a page photo: lighting, contrast, ink, skew. */
function analyze(img) {
  const gray = toGray(img);
  const bg = boxBlur(gray, Math.max(12, Math.round(Math.min(gray.width, gray.height) / 8)));
  let bgMin = 255, bgMax = 0, sum = 0;
  for (let i = 0; i < bg.data.length; i++) {
    if (bg.data[i] < bgMin) bgMin = bg.data[i];
    if (bg.data[i] > bgMax) bgMax = bg.data[i];
    sum += gray.data[i];
  }
  const binary = adaptiveThreshold(flattenIllumination(gray));
  let ink = 0;
  for (const v of binary.data) if (v === 0) ink++;
  const skew = estimateSkew(binary);
  const unevenness = bgMax > 0 ? Math.round(((bgMax - bgMin) / bgMax) * 100) : 0;
  const inkCoverage = Math.round((ink / binary.data.length) * 1000) / 10;
  const issues = [];
  if (unevenness > 25) issues.push('uneven lighting or shadow across the page');
  if (Math.abs(skew.angle) >= 0.5) issues.push('page is skewed by about ' + skew.angle + ' degrees');
  if (inkCoverage < 0.5) issues.push('very little ink detected — blank page or too faint');
  if (inkCoverage > 45) issues.push('ink coverage is very high — dark background or photo, not a document');
  return {
    width: gray.width, height: gray.height,
    meanBrightness: Math.round(sum / gray.data.length),
    backgroundRange: [bgMin, bgMax], unevennessPct: unevenness,
    inkCoveragePct: inkCoverage,
    skewDegrees: skew.angle, skewConfidence: Math.round(skew.confidence * 100) / 100,
    issues,
  };
}

/**
 * Full restoration pipeline.
 * options: { mode: 'bw'|'gray'|'soft', deskew: true, crop: true,
 *            offset, strength, margin }
 * Returns { image, report }.
 */
function restore(img, options) {
  const opts = options || {};
  const mode = opts.mode || 'bw';
  if (!['bw', 'gray', 'soft'].includes(mode)) throw new Error('mode must be bw, gray, or soft');
  const before = analyze(img);
  let plane = flattenIllumination(toGray(img), { strength: opts.strength });
  let corrected = 0;
  if (opts.deskew !== false) {
    const probe = adaptiveThreshold(plane, { offset: opts.offset });
    const skew = estimateSkew(probe);
    if (Math.abs(skew.angle) >= 0.3) {
      plane = rotateGray(plane, -skew.angle);
      corrected = skew.angle;
    }
  }
  let out;
  if (mode === 'bw') out = despeckle(adaptiveThreshold(plane, { offset: opts.offset }));
  else if (mode === 'gray') out = contrastStretch(plane);
  else out = plane;
  let cropped = null;
  if (opts.crop !== false) {
    const binary = mode === 'bw' ? out : despeckle(adaptiveThreshold(out, { offset: opts.offset }));
    const bounds = inkBounds(binary, opts.margin === undefined ? 16 : opts.margin);
    if (bounds && (bounds.width < out.width || bounds.height < out.height)) {
      out = cropGray(out, bounds);
      cropped = bounds;
    }
  }
  return {
    image: grayToImage(out),
    report: {
      mode, inputSize: [img.width, img.height], outputSize: [out.width, out.height],
      skewCorrectedDegrees: corrected, cropped,
      unevennessPct: before.unevennessPct, inkCoveragePct: before.inkCoveragePct,
      issues: before.issues,
    },
  };
}

/* ---- Netpbm (PPM/PGM) IO: the CLI's dependency-free image format ---- */

function parseNetpbm(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let pos = 0;
  const token = () => {
    for (;;) {
      while (pos < bytes.length && bytes[pos] <= 32) pos++;
      if (bytes[pos] === 35) { while (pos < bytes.length && bytes[pos] !== 10) pos++; continue; }
      break;
    }
    const start = pos;
    while (pos < bytes.length && bytes[pos] > 32) pos++;
    return String.fromCharCode.apply(null, bytes.subarray(start, pos));
  };
  const magic = token();
  if (!['P2', 'P3', 'P5', 'P6'].includes(magic)) {
    throw new Error('unsupported format "' + magic + '" — DK-7 reads PPM/PGM (P2/P3/P5/P6); use the studio for PNG/JPEG');
  }
  const width = parseInt(token(), 10);
  const height = parseInt(token(), 10);
  const maxval = parseInt(token(), 10);
  if (!(width > 0 && height > 0 && maxval > 0 && maxval < 65536)) throw new Error('bad Netpbm header');
  const channels = (magic === 'P3' || magic === 'P6') ? 3 : 1;
  const count = width * height * channels;
  const scale = (v) => Math.round((v / maxval) * 255);
  const samples = new Uint8ClampedArray(count);
  if (magic === 'P2' || magic === 'P3') {
    for (let i = 0; i < count; i++) samples[i] = scale(parseInt(token(), 10) || 0);
  } else {
    pos++; // single whitespace after maxval
    const bytesPer = maxval > 255 ? 2 : 1;
    if (bytes.length - pos < count * bytesPer) throw new Error('truncated Netpbm data');
    for (let i = 0; i < count; i++) {
      const v = bytesPer === 2 ? (bytes[pos] << 8) | bytes[pos + 1] : bytes[pos];
      pos += bytesPer;
      samples[i] = scale(v);
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    if (channels === 3) {
      data[j] = samples[i * 3]; data[j + 1] = samples[i * 3 + 1]; data[j + 2] = samples[i * 3 + 2];
    } else {
      data[j] = samples[i]; data[j + 1] = samples[i]; data[j + 2] = samples[i];
    }
    data[j + 3] = 255;
  }
  return { width, height, data };
}

function toPGM(gray) {
  const header = 'P5\n' + gray.width + ' ' + gray.height + '\n255\n';
  const out = new Uint8Array(header.length + gray.data.length);
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  out.set(gray.data, header.length);
  return out;
}

const api = {
  toGray, grayToImage, boxBlur, flattenIllumination, otsu, adaptiveThreshold,
  despeckle, contrastStretch, inkBounds, cropGray, estimateSkew, rotateGray,
  analyze, restore, parseNetpbm, toPGM,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.DK7 = api;
