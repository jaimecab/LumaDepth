/**
 * 3 Built-in Studio Showcase Scenes with Mathematically Exact Ground-Truth 3D Depth Maps.
 * Enables instant 0.1s interactive WOW (relighting, DSLR bokeh, Z-depth text, parallax & STL)
 * BEFORE the user optionally drops their own photo and runs Depth Anything V2 in WebGPU/WASM.
 */

export interface ShowcaseScene {
  id: string;
  label: string;
  tagline: string;
  defaultText: string;
  defaultTextZ: number;
  defaultFocusZ: number;
  defaultLight: { x: number; y: number; color: string };
  colorCanvas: HTMLCanvasElement;
  depthCanvas: HTMLCanvasElement;
  depthRgba: Uint8ClampedArray;
  width: number;
  height: number;
}

const W = 960;
const H = 640;

function makeCanvas(w = W, h = H): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function setDepthSphere(buf: Float32Array, cx: number, cy: number, rx: number, ry: number, baseZ: number, heightZ: number) {
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    const ny = (y - cy) / ry;
    for (let x = x0; x <= x1; x++) {
      const nx = (x - cx) / rx;
      const d2 = nx * nx + ny * ny;
      if (d2 <= 1) {
        const z = baseZ + Math.sqrt(1 - d2) * heightZ;
        const idx = y * W + x;
        if (z > buf[idx]) buf[idx] = z;
      }
    }
  }
}

function writeDepthCanvas(buf: Float32Array): { canvas: HTMLCanvasElement; rgba: Uint8ClampedArray } {
  const [canvas, ctx] = makeCanvas();
  const img = ctx.createImageData(W, H);
  const data = img.data;
  for (let i = 0; i < W * H; i++) {
    const v = Math.round(clamp01(buf[i]) * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, rgba: data };
}

function buildSculpturePortrait(): ShowcaseScene {
  const [colorCanvas, ctx] = makeCanvas();
  const depth = new Float32Array(W * H);

  // Studio cyclorama backdrop (far depth 0.08..0.22)
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.55, '#1e293b');
  bg.addColorStop(1, '#090d16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // Subtle architectural ribs
  for (let i = 0; i < 12; i++) {
    const rx = i * 88 + 10;
    const rg = ctx.createLinearGradient(rx, 0, rx + 50, 0);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(0.5, 'rgba(148,163,184,0.08)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(rx, 0, 50, H);
  }
  // Ambient back halo
  const halo = ctx.createRadialGradient(W * 0.5, H * 0.42, 40, W * 0.5, H * 0.42, 340);
  halo.addColorStop(0, 'rgba(56,189,248,0.22)');
  halo.addColorStop(0.5, 'rgba(245,158,11,0.08)');
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) depth[y * W + x] = 0.08;
  }

  // Mid-depth geometric ring behind bust (depth ~0.46)
  ctx.save();
  ctx.strokeStyle = 'rgba(245,158,11,0.45)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(W * 0.5, H * 0.43, 195, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dist = Math.hypot(x - W * 0.5, y - H * 0.43);
      if (Math.abs(dist - 195) < 10) depth[y * W + x] = Math.max(depth[y * W + x], 0.46);
    }
  }

  // Sculpted Marble Bust — Pedestal + Shoulders + Neck + Head + Cheek/Nose contours
  // Shoulders
  const shGrad = ctx.createLinearGradient(W * 0.3, H * 0.65, W * 0.72, H * 0.98);
  shGrad.addColorStop(0, '#e2e8f0');
  shGrad.addColorStop(0.5, '#cbd5e1');
  shGrad.addColorStop(1, '#475569');
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.94, 210, 145, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(W * 0.72, H);
  ctx.lineTo(W * 0.28, H);
  ctx.closePath();
  ctx.fill();
  setDepthSphere(depth, W * 0.5, H * 0.94, 210, 145, 0.42, 0.32);

  // Neck
  const neckGrad = ctx.createLinearGradient(W * 0.43, H * 0.52, W * 0.57, H * 0.72);
  neckGrad.addColorStop(0, '#94a3b8');
  neckGrad.addColorStop(0.5, '#e2e8f0');
  neckGrad.addColorStop(1, '#64748b');
  ctx.fillStyle = neckGrad;
  ctx.beginPath();
  ctx.roundRect(W * 0.445, H * 0.56, W * 0.11, H * 0.24, 28);
  ctx.fill();
  setDepthSphere(depth, W * 0.5, H * 0.68, 56, 85, 0.48, 0.26);

  // Head
  const headGrad = ctx.createRadialGradient(W * 0.46, H * 0.33, 24, W * 0.5, H * 0.41, 155);
  headGrad.addColorStop(0, '#f8fafc');
  headGrad.addColorStop(0.55, '#cbd5e1');
  headGrad.addColorStop(1, '#334155');
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.41, 108, 140, 0, 0, Math.PI * 2);
  ctx.fill();
  setDepthSphere(depth, W * 0.5, H * 0.41, 108, 140, 0.52, 0.36);

  // Sculpted crown / brow / cheekbones / nose ridge / chin
  setDepthSphere(depth, W * 0.5, H * 0.36, 90, 56, 0.62, 0.26);
  setDepthSphere(depth, W * 0.5, H * 0.43, 20, 46, 0.72, 0.22); // nose ridge
  setDepthSphere(depth, W * 0.5, H * 0.52, 34, 30, 0.68, 0.18); // chin
  // Subtle facial shadows for painted look even before shader lighting
  ctx.fillStyle = 'rgba(15,23,42,0.22)';
  ctx.beginPath(); ctx.ellipse(W * 0.455, H * 0.39, 20, 9, -0.1, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(W * 0.545, H * 0.39, 20, 9, 0.1, 0, Math.PI * 2); ctx.fill();
  // Hair/visor crown accent
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.295, 106, 52, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Foreground out-of-focus floating prism orbs (near depth 0.94..0.99)
  const drawOrb = (ox: number, oy: number, r: number, col: string) => {
    const og = ctx.createRadialGradient(ox - r * 0.3, oy - r * 0.3, 4, ox, oy, r);
    og.addColorStop(0, col);
    og.addColorStop(0.7, 'rgba(30,41,59,0.85)');
    og.addColorStop(1, 'rgba(15,23,42,0.2)');
    ctx.fillStyle = og;
    ctx.beginPath(); ctx.arc(ox, oy, r, 0, Math.PI * 2); ctx.fill();
    setDepthSphere(depth, ox, oy, r, r, 0.82, 0.16);
  };
  drawOrb(115, 515, 58, 'rgba(245,158,11,0.9)');
  drawOrb(850, 150, 44, 'rgba(56,189,248,0.9)');

  const { canvas: depthCanvas, rgba: depthRgba } = writeDepthCanvas(depth);
  return {
    id: 'bust',
    label: 'Sculpture Studio',
    tagline: 'Normal relighting, bokeh & marble bust relief',
    defaultText: 'ATELIER',
    defaultTextZ: 0.49,
    defaultFocusZ: 0.82,
    defaultLight: { x: 0.28, y: 0.25, color: '#fbbf24' },
    colorCanvas,
    depthCanvas,
    depthRgba,
    width: W,
    height: H,
  };
}

function buildAlpineHorizon(): ShowcaseScene {
  const [colorCanvas, ctx] = makeCanvas();
  const depth = new Float32Array(W * H);

  // Twilight sky (far depth 0.04)
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.72);
  sky.addColorStop(0, '#0c1428');
  sky.addColorStop(0.45, '#3b2447');
  sky.addColorStop(0.82, '#c2593f');
  sky.addColorStop(1, '#f5a65b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < W * H; i++) depth[i] = 0.05;

  // Glowing sun disc
  const sun = ctx.createRadialGradient(W * 0.62, H * 0.34, 18, W * 0.62, H * 0.34, 120);
  sun.addColorStop(0, '#fff7ed');
  sun.addColorStop(0.4, '#fdba74');
  sun.addColorStop(1, 'rgba(245,158,11,0)');
  ctx.fillStyle = sun;
  ctx.beginPath(); ctx.arc(W * 0.62, H * 0.34, 120, 0, Math.PI * 2); ctx.fill();

  const drawRidge = (
    profileFn: (x: number) => number,
    colorTop: string,
    colorBot: string,
    zVal: number
  ) => {
    const g = ctx.createLinearGradient(0, H * 0.25, 0, H);
    g.addColorStop(0, colorTop);
    g.addColorStop(1, colorBot);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x < W; x++) {
      const yTop = Math.round(profileFn(x));
      ctx.lineTo(x, yTop);
      for (let y = Math.max(0, yTop); y < H; y++) {
        depth[y * W + x] = Math.max(depth[y * W + x], zVal);
      }
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
  };

  // Far mountain range (depth ~0.24)
  drawRidge(
    (x) => 315 - Math.abs(Math.sin(x * 0.0055 + 0.5)) * 125 - Math.sin(x * 0.017) * 24,
    '#5c3b5c',
    '#2a1d35',
    0.24
  );

  // Mid hero snow peak (depth ~0.52) — Z-text slots cleanly behind/in front of this!
  drawRidge(
    (x) => {
      const peak = Math.max(0, 1 - Math.abs(x - W * 0.48) / 290) * 255;
      const shoulder = Math.max(0, 1 - Math.abs(x - W * 0.82) / 260) * 140;
      return 435 - Math.max(peak, shoulder) - Math.sin(x * 0.025) * 14;
    },
    '#e2e8f0',
    '#1e293b',
    0.52
  );

  // Snow highlight facet on hero peak
  ctx.fillStyle = 'rgba(255,247,237,0.32)';
  ctx.beginPath();
  ctx.moveTo(W * 0.48, 180);
  ctx.lineTo(W * 0.62, 345);
  ctx.lineTo(W * 0.46, 360);
  ctx.closePath();
  ctx.fill();

  // Foreground dark valley + pine silhouette (depth ~0.88)
  drawRidge(
    (x) => {
      const valley = 505 + Math.cos((x / W) * Math.PI * 2) * 38;
      const pine = (x % 38 < 18 && (x < 240 || x > 720)) ? -28 - (x % 19) * 1.4 : 0;
      return valley + pine;
    },
    '#0f172a',
    '#020617',
    0.88
  );

  // Foreground torii gate / minimalist arch on left-center (depth ~0.92)
  ctx.fillStyle = '#18181b';
  ctx.fillRect(190, 425, 16, 130);
  ctx.fillRect(286, 425, 16, 130);
  ctx.fillStyle = '#9a3412';
  ctx.fillRect(168, 412, 156, 16);
  ctx.fillRect(180, 444, 132, 10);
  for (let y = 412; y <= 555; y++) {
    for (let x = 168; x <= 324; x++) {
      const onBar = y < 428 || (y >= 444 && y <= 454 && x >= 180 && x <= 312);
      const onPost = y >= 425 && ((x >= 190 && x <= 206) || (x >= 286 && x <= 302));
      if (onBar || onPost) depth[y * W + x] = 0.92;
    }
  }

  const { canvas: depthCanvas, rgba: depthRgba } = writeDepthCanvas(depth);
  return {
    id: 'alpine',
    label: 'Alpine Horizon',
    tagline: 'Z-depth typography, mist & 3D dolly parallax',
    defaultText: 'HORIZON',
    defaultTextZ: 0.42,
    defaultFocusZ: 0.56,
    defaultLight: { x: 0.62, y: 0.34, color: '#fb923c' },
    colorCanvas,
    depthCanvas,
    depthRgba,
    width: W,
    height: H,
  };
}

function buildCeramicStillLife(): ShowcaseScene {
  const [colorCanvas, ctx] = makeCanvas();
  const depth = new Float32Array(W * H);

  // Warm studio sweep
  const bg = ctx.createRadialGradient(W * 0.45, H * 0.3, 60, W * 0.5, H * 0.5, 680);
  bg.addColorStop(0, '#27272a');
  bg.addColorStop(0.6, '#18181b');
  bg.addColorStop(1, '#09090b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y++) {
    const z = y > H * 0.66 ? 0.25 + ((y - H * 0.66) / (H * 0.34)) * 0.58 : 0.12;
    for (let x = 0; x < W; x++) depth[y * W + x] = z;
  }

  // Table plane
  const tbl = ctx.createLinearGradient(0, H * 0.66, 0, H);
  tbl.addColorStop(0, '#3f3f46');
  tbl.addColorStop(1, '#18181b');
  ctx.fillStyle = tbl;
  ctx.fillRect(0, H * 0.66, W, H * 0.34);

  // Helper to paint ceramic sphere
  const paintSphere = (cx: number, cy: number, r: number, cHi: string, cMid: string, cLo: string, baseZ: number, hZ: number) => {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(cx + r * 0.16, cy + r * 0.88, r * 0.92, r * 0.22, 0, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.08, cx, cy, r);
    g.addColorStop(0, cHi); g.addColorStop(0.55, cMid); g.addColorStop(1, cLo);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    setDepthSphere(depth, cx, cy, r, r, baseZ, hZ);
  };

  paintSphere(660, 345, 118, '#bae6fd', '#38bdf8', '#0c4a6e', 0.32, 0.30); // far cyan sphere
  paintSphere(310, 395, 102, '#fed7aa', '#d97706', '#451a03', 0.48, 0.34); // mid terracotta sphere
  paintSphere(495, 420, 128, '#f4f4f5', '#a1a1aa', '#27272a', 0.56, 0.38); // hero matte porcelain sphere

  // Foreground small pebble (very close depth)
  paintSphere(190, 525, 42, '#fde68a', '#b45309', '#451a03', 0.78, 0.18);

  const { canvas: depthCanvas, rgba: depthRgba } = writeDepthCanvas(depth);
  return {
    id: 'ceramic',
    label: 'Ceramic Still Life',
    tagline: 'Physical specular relighting & crisp STL relief',
    defaultText: 'CERAMIC',
    defaultTextZ: 0.45,
    defaultFocusZ: 0.86,
    defaultLight: { x: 0.24, y: 0.24, color: '#f8fafc' },
    colorCanvas,
    depthCanvas,
    depthRgba,
    width: W,
    height: H,
  };
}

export function createShowcaseScenes(): ShowcaseScene[] {
  return [buildAlpineHorizon(), buildCeramicStillLife(), buildSculpturePortrait()];
}
