/**
 * LumaDepth Watertight Binary STL Relief & Lithophane Kernel
 * Pure zero-dependency ESM module shared by the browser studio and Node.js tests.
 *
 * Winding convention: right-hand rule outward normals across ALL faces:
 * - Front relief surface (facing +Z)
 * - Flat solid backplane at z = 0 (facing -Z)
 * - 4 closed perimeter side walls (facing -X, +X, -Y, +Y)
 *
 * Guaranteed closed 2-manifold mesh: every directed half-edge (A -> B) has an exact
 * opposite half-edge (B -> A) with zero open boundary holes.
 */

const MAX_TRIANGLES = 2_000_000;

function sanitizePositiveOption(raw, fallback, min, max, name) {
  const num = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid STL option "${name}": expected a finite number.`);
  }
  return Math.min(max, Math.max(min, num));
}

function sanitizeHeader(label) {
  let ascii = '';
  for (let i = 0; i < label.length && ascii.length < 80; i++) {
    const code = label.charCodeAt(i);
    ascii += code >= 0x20 && code <= 0x7e ? label[i] : '?';
  }
  // Avoid leading "solid" so strict binary/ASCII STL sniffers never misclassify as ASCII STL.
  if (/^\s*solid\b/i.test(ascii)) {
    ascii = `LumaDepth ${ascii}`.slice(0, 80);
  }
  return ascii;
}

export function generateWatertightReliefStl(depthGrid, width, height, options = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) {
    throw new Error(`Invalid grid dimensions: width=${width}, height=${height} (integers >= 2 required).`);
  }
  if (!depthGrid || depthGrid.length !== width * height) {
    throw new Error(`Invalid depth grid: expected ${width}x${height} = ${width * height} samples.`);
  }
  const widthMm = sanitizePositiveOption(options.widthMm, 120, 10, 1000, 'widthMm');
  const baseMm = sanitizePositiveOption(options.baseMm, 1.6, 0.4, 50, 'baseMm');
  const reliefMm = sanitizePositiveOption(options.reliefMm, 6.0, 0.5, 100, 'reliefMm');
  const invert = Boolean(options.invert ?? false); // invert=true for backlit lithophanes
  const label = sanitizeHeader(String(options.headerLabel ?? 'LumaDepth Watertight Binary STL v0.1.0'));

  const heightMm = widthMm * ((height - 1) / (width - 1));
  const dx = widthMm / (width - 1);
  const dy = heightMm / (height - 1);

  const zAt = (ix, iy) => {
    const raw = depthGrid[iy * width + ix];
    const clamped = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    const d = invert ? 1 - clamped : clamped;
    return baseMm + d * reliefMm;
  };

  // X goes left->right (0..widthMm), Y goes bottom->top (0..heightMm) so image row 0 is at top (+heightMm)
  const frontPt = (ix, iy) => [ix * dx, (height - 1 - iy) * dy, zAt(ix, iy)];
  const backPt = (ix, iy) => [ix * dx, (height - 1 - iy) * dy, 0];

  const cellsX = width - 1;
  const cellsY = height - 1;
  // Front surface + backplane + 4 side walls
  const triCount = 2 * cellsX * cellsY + 2 * cellsX * cellsY + 4 * cellsX + 4 * cellsY;
  if (triCount > MAX_TRIANGLES) {
    throw new Error(`Grid too large: ${triCount} triangles exceeds maximum safe limit (${MAX_TRIANGLES}).`);
  }
  const byteLength = 84 + triCount * 50;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);

  // 80-byte sanitized ASCII header
  for (let i = 0; i < label.length; i++) {
    u8[i] = label.charCodeAt(i);
  }
  view.setUint32(80, triCount, true);

  let offset = 84;
  let writtenTris = 0;

  const writeTri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len <= 1e-12) {
      throw new Error('Encountered degenerate zero-area triangle during STL generation.');
    }
    nx /= len;
    ny /= len;
    nz /= len;
    view.setFloat32(offset, nx, true); offset += 4;
    view.setFloat32(offset, ny, true); offset += 4;
    view.setFloat32(offset, nz, true); offset += 4;
    view.setFloat32(offset, a[0], true); offset += 4;
    view.setFloat32(offset, a[1], true); offset += 4;
    view.setFloat32(offset, a[2], true); offset += 4;
    view.setFloat32(offset, b[0], true); offset += 4;
    view.setFloat32(offset, b[1], true); offset += 4;
    view.setFloat32(offset, b[2], true); offset += 4;
    view.setFloat32(offset, c[0], true); offset += 4;
    view.setFloat32(offset, c[1], true); offset += 4;
    view.setFloat32(offset, c[2], true); offset += 4;
    view.setUint16(offset, 0, true); offset += 2;
    writtenTris++;
  };

  for (let iy = 0; iy < cellsY; iy++) {
    for (let ix = 0; ix < cellsX; ix++) {
      const fTL = frontPt(ix, iy);
      const fTR = frontPt(ix + 1, iy);
      const fBL = frontPt(ix, iy + 1);
      const fBR = frontPt(ix + 1, iy + 1);
      writeTri(fBL, fBR, fTR);
      writeTri(fBL, fTR, fTL);

      const bTL = backPt(ix, iy);
      const bTR = backPt(ix + 1, iy);
      const bBL = backPt(ix, iy + 1);
      const bBR = backPt(ix + 1, iy + 1);
      writeTri(bBL, bTR, bBR);
      writeTri(bBL, bTL, bTR);
    }
  }

  // Top edge (iy = 0, facing +Y)
  for (let ix = 0; ix < cellsX; ix++) {
    const fTL = frontPt(ix, 0);
    const fTR = frontPt(ix + 1, 0);
    const bTL = backPt(ix, 0);
    const bTR = backPt(ix + 1, 0);
    writeTri(fTL, fTR, bTR);
    writeTri(fTL, bTR, bTL);
  }

  // Bottom edge (iy = cellsY, facing -Y)
  for (let ix = 0; ix < cellsX; ix++) {
    const fBL = frontPt(ix, cellsY);
    const fBR = frontPt(ix + 1, cellsY);
    const bBL = backPt(ix, cellsY);
    const bBR = backPt(ix + 1, cellsY);
    writeTri(fBR, fBL, bBL);
    writeTri(fBR, bBL, bBR);
  }

  // Left edge (ix = 0, facing -X)
  for (let iy = 0; iy < cellsY; iy++) {
    const fTL = frontPt(0, iy);
    const fBL = frontPt(0, iy + 1);
    const bTL = backPt(0, iy);
    const bBL = backPt(0, iy + 1);
    writeTri(fBL, fTL, bTL);
    writeTri(fBL, bTL, bBL);
  }

  // Right edge (ix = cellsX, facing +X)
  for (let iy = 0; iy < cellsY; iy++) {
    const fTR = frontPt(cellsX, iy);
    const fBR = frontPt(cellsX, iy + 1);
    const bTR = backPt(cellsX, iy);
    const bBR = backPt(cellsX, iy + 1);
    writeTri(fTR, fBR, bBR);
    writeTri(fTR, bBR, bTR);
  }

  return {
    buffer,
    triCount: writtenTris,
    byteLength: buffer.byteLength,
    dimensionsMm: {
      width: Number(widthMm.toFixed(2)),
      height: Number(heightMm.toFixed(2)),
      maxDepth: Number((baseMm + reliefMm).toFixed(2)),
    },
  };
}

/**
 * Resample an RGBA ImageData grayscale depth buffer into a bilinearly interpolated
 * Float32Array grid for watertight STL relief/lithophane export.
 */
export function downsampleDepthToGrid(rgba, srcW, srcH, targetMaxDim = 160) {
  if (!Number.isInteger(srcW) || !Number.isInteger(srcH) || srcW < 1 || srcH < 1) {
    throw new Error(`Invalid source dimensions: ${srcW}x${srcH}`);
  }
  if (!rgba || rgba.length < srcW * srcH * 4) {
    throw new Error(`Invalid RGBA buffer length: expected at least ${srcW * srcH * 4}, got ${rgba?.length ?? 0}`);
  }
  const safeMax = Number.isFinite(Number(targetMaxDim))
    ? Math.max(2, Math.min(512, Math.round(Number(targetMaxDim))))
    : 160;
  const aspect = srcW / srcH;
  const gridW = aspect >= 1 ? safeMax : Math.max(2, Math.round(safeMax * aspect));
  const gridH = aspect >= 1 ? Math.max(2, Math.round(safeMax / aspect)) : safeMax;
  const grid = new Float32Array(gridW * gridH);

  for (let y = 0; y < gridH; y++) {
    const fy = (y / (gridH - 1)) * (srcH - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < gridW; x++) {
      const fx = (x / (gridW - 1)) * (srcW - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const tx = fx - x0;

      const c00 = rgba[(y0 * srcW + x0) * 4];
      const c10 = rgba[(y0 * srcW + x1) * 4];
      const c01 = rgba[(y1 * srcW + x0) * 4];
      const c11 = rgba[(y1 * srcW + x1) * 4];
      const top = c00 + (c10 - c00) * tx;
      const bot = c01 + (c11 - c01) * tx;
      grid[y * gridW + x] = (top + (bot - top) * ty) / 255;
    }
  }
  return { grid, width: gridW, height: gridH };
}
