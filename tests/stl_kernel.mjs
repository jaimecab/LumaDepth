/**
 * Watertight 2-Manifold Verification Suite for LumaDepth Binary STL Kernel
 * Verifies exact binary byte count, bounding box, outward unit normals,
 * geometric normal agreement, positive signed volume, directed half-edge pairing
 * (0 open boundary edges, 0 duplicate edges), lithophane invert mode, header
 * sanitization, bilinear resampling, and invalid-input guards.
 */
import assert from 'node:assert/strict';
import { generateWatertightReliefStl, downsampleDepthToGrid } from '../shared/stlKernel.mjs';

function verifyManifoldStl(buffer, label) {
  const view = new DataView(buffer);
  const triCount = view.getUint32(80, true);
  assert.equal(buffer.byteLength, 84 + triCount * 50, `${label}: invalid STL byte length`);

  const headerBytes = new Uint8Array(buffer, 0, 80);
  const headerStr = new TextDecoder('ascii').decode(headerBytes).replace(/\0+$/, '');
  assert.ok(!/^\s*solid\b/i.test(headerStr), `${label}: binary STL header starts with "solid"`);

  const q = (v) => Math.round(v * 10000);
  const vKey = (x, y, z) => `${q(x)},${q(y)},${q(z)}`;
  const halfEdges = new Map();

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let signedVolume6 = 0;

  for (let i = 0; i < triCount; i++) {
    const off = 84 + i * 50;
    const nx = view.getFloat32(off, true);
    const ny = view.getFloat32(off + 4, true);
    const nz = view.getFloat32(off + 8, true);
    const nLen = Math.hypot(nx, ny, nz);
    assert.ok(Math.abs(nLen - 1) < 1e-3, `${label}: non-unit normal at tri ${i}: ${nLen}`);

    const pts = [];
    const verts = [];
    for (let k = 0; k < 3; k++) {
      const x = view.getFloat32(off + 12 + k * 12, true);
      const y = view.getFloat32(off + 16 + k * 12, true);
      const z = view.getFloat32(off + 20 + k * 12, true);
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `${label}: non-finite vertex`);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      pts.push([x, y, z]);
      verts.push(vKey(x, y, z));
    }

    // Verify stored normal matches geometric winding normal
    const [a, b, c] = pts;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const gx = uy * vz - uz * vy;
    const gy = uz * vx - ux * vz;
    const gz = ux * vy - uy * vx;
    const gLen = Math.hypot(gx, gy, gz);
    assert.ok(gLen > 1e-8, `${label}: degenerate triangle area at tri ${i}`);
    const dot = (nx * gx + ny * gy + nz * gz) / gLen;
    assert.ok(dot > 0.999, `${label}: stored normal disagrees with winding at tri ${i}: dot=${dot}`);

    // Accumulate signed tetrahedron volume * 6 = a · (b x c)
    const cx = b[1] * c[2] - b[2] * c[1];
    const cy = b[2] * c[0] - b[0] * c[2];
    const cz = b[0] * c[1] - b[1] * c[0];
    signedVolume6 += a[0] * cx + a[1] * cy + a[2] * cz;

    // Track directed half-edges (a->b, b->c, c->a)
    for (let k = 0; k < 3; k++) {
      const edge = `${verts[k]}->${verts[(k + 1) % 3]}`;
      halfEdges.set(edge, (halfEdges.get(edge) || 0) + 1);
    }
  }

  let openEdges = 0;
  let duplicateEdges = 0;
  for (const [edge, count] of halfEdges.entries()) {
    if (count !== 1) duplicateEdges++;
    const [a, b] = edge.split('->');
    const opp = `${b}->${a}`;
    if (halfEdges.get(opp) !== 1) openEdges++;
  }

  assert.equal(duplicateEdges, 0, `${label}: found ${duplicateEdges} duplicate directed half-edges`);
  assert.equal(openEdges, 0, `${label}: mesh is NOT watertight (${openEdges} open/unpaired half-edges)`);
  const volumeMm3 = signedVolume6 / 6;
  assert.ok(volumeMm3 > 0, `${label}: expected positive outward signed volume, got ${volumeMm3}`);

  return { triCount, minX, maxX, minY, maxY, minZ, maxZ, volumeMm3 };
}

// Test 1: Sculpted dome relief (24x18 grid)
const W = 24, H = 18;
const grid = new Float32Array(W * H);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const dx = (x / (W - 1)) * 2 - 1;
    const dy = (y / (H - 1)) * 2 - 1;
    grid[y * W + x] = Math.max(0, 1 - Math.hypot(dx, dy));
  }
}
const relief = generateWatertightReliefStl(grid, W, H, {
  widthMm: 100,
  baseMm: 2,
  reliefMm: 8,
  headerLabel: 'solid spoofed non-ascii \u00e9',
});
const m1 = verifyManifoldStl(relief.buffer, 'ReliefDome');
assert.ok(Math.abs(m1.maxX - 100) < 0.01);
assert.ok(Math.abs(m1.minZ - 0) < 0.01);
assert.ok(m1.maxZ > 9.2 && m1.maxZ <= 10.01);

// Test 2: Inverted lithophane mode (center thinner than border!)
const litho = generateWatertightReliefStl(grid, W, H, { widthMm: 120, baseMm: 0.8, reliefMm: 3.2, invert: true });
const m2 = verifyManifoldStl(litho.buffer, 'LithophaneInvert');
assert.ok(Math.abs(m2.maxZ - 4.0) < 0.01);

// Test 3: Bilinear downsample RGBA helper -> watertight STL
const rgba = new Uint8ClampedArray(64 * 48 * 4);
for (let i = 0; i < 64 * 48; i++) {
  const v = Math.round(((i % 64) / 63) * 255);
  rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
}
const ds = downsampleDepthToGrid(rgba, 64, 48, 20);
const st = generateWatertightReliefStl(ds.grid, ds.width, ds.height);
const m3 = verifyManifoldStl(st.buffer, 'DownsampledRamp');

// Test 4: Bilinear interpolation smoothness (mid-point of 0 and 255 == ~0.5)
const tiny = new Uint8ClampedArray([
  0, 0, 0, 255, 255, 255, 255, 255,
  0, 0, 0, 255, 255, 255, 255, 255,
]);
const interp = downsampleDepthToGrid(tiny, 2, 2, 3);
assert.equal(interp.width, 3);
assert.equal(interp.height, 3);
assert.ok(Math.abs(interp.grid[1] - 0.5) < 0.01, `Expected bilinear midpoint ~0.5, got ${interp.grid[1]}`);

// Test 5: Invalid inputs MUST throw cleanly instead of corrupting STL / propagating NaN
assert.throws(() => generateWatertightReliefStl(new Float32Array(5), 2.5, 2));
assert.throws(() => generateWatertightReliefStl(grid, W, H, { widthMm: NaN }));
assert.throws(() => generateWatertightReliefStl(grid, W, H, { reliefMm: Infinity }));
assert.throws(() => downsampleDepthToGrid(new Uint8ClampedArray(4), 2, 2, 10));
const minGrid = downsampleDepthToGrid(tiny, 2, 2, 1); // clamped safely to 2x2
assert.equal(minGrid.width, 2);
assert.equal(minGrid.height, 2);
assert.ok(Number.isFinite(minGrid.grid[0]) && Number.isFinite(minGrid.grid[3]));

console.log(
  `STL_KERNEL_ALL_PASSED | relief=${m1.triCount} tris (vol=${m1.volumeMm3.toFixed(0)}mm3) | litho=${m2.triCount} tris | ramp=${m3.triCount} tris | open_edges=0 | duplicate_edges=0 | invalid_guards=5/5`
);
