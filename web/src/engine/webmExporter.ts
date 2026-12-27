/**
 * Safe MP4/WebM 3D Spatial Parallax & Product Light Sweep Video Exporter (MediaRecorder).
 * - All 5 motion presets use strictly C1-periodic closed trajectories: f(0) = f(1) and f'(0) = f'(1).
 * - Renders exact t=0 frame BEFORE rec.start() and closing t=1 frame BEFORE rec.stop()
 *   so frame 0 matches the final frame seamlessly on every loop.
 * - Supports native browser MP4 (H.264/AVC) when MediaRecorder reports support, with WebM fallback.
 */
import type { RenderParams, WebGLDepthStage } from './webglStage';

export type MotionPreset = 'orbit' | 'dolly' | 'breathing' | 'light-sweep' | 'product-sweep';

export interface VideoMimeInfo {
  mime: string;
  ext: 'mp4' | 'webm';
}

export function detectMp4Mime(): string | null {
  if (typeof window === 'undefined' || !('MediaRecorder' in window)) return null;
  return (
    [
      'video/mp4;codecs=avc1.640028',
      'video/mp4;codecs=avc1.42E028',
      'video/mp4;codecs=avc1.42E01F',
      'video/mp4;codecs=avc1',
      'video/mp4',
    ].find((m) => MediaRecorder.isTypeSupported(m)) || null
  );
}

export function detectWebmMime(): string | null {
  if (typeof window === 'undefined' || !('MediaRecorder' in window)) return null;
  return (
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) || null
  );
}

export function detectVideoMime(): VideoMimeInfo | null {
  const mp4 = detectMp4Mime();
  if (mp4) return { mime: mp4, ext: 'mp4' };
  const webm = detectWebmMime();
  if (webm) return { mime: webm, ext: 'webm' };
  return null;
}

/** Shared strictly C1-periodic closed motion curve used by live preview and video export. */
export function applyMotionFrame(
  base: RenderParams,
  preset: MotionPreset,
  t: number // 0..1 normalized loop position
): RenderParams {
  const u = Math.max(0, Math.min(1, t));
  const ang = u * Math.PI * 2;
  const s = 0.5 - 0.5 * Math.cos(ang); // smooth 0 -> 1 -> 0, s(0)=s(1)=0, s'(0)=s'(1)=0
  const p: RenderParams = { ...base, showReticle: false, showProtectOverlay: false };
  if (preset === 'orbit') {
    p.camX = Math.sin(ang) * 0.65;
    p.camY = Math.cos(ang) * 0.35;
    p.camZoom = 1.07;
  } else if (preset === 'dolly') {
    p.camX = Math.sin(ang) * s * 0.24;
    p.camZoom = 1.02 + s * 0.14;
  } else if (preset === 'breathing') {
    p.camX = Math.sin(ang) * s * 0.32;
    p.camY = (0.5 - 0.5 * Math.cos(ang * 2)) * 0.10;
    p.focusZ = 0.25 + s * 0.6;
    p.camZoom = 1.05;
  } else if (preset === 'product-sweep') {
    // Strictly closed C1-periodic 6s loop for product shots:
    // - Foreground label stays pixel-locked (camZoom=1.0, pMask=1 in shader)
    // - Background shifts smoothly with real AI depth parallax (camX = sin(ang)*s*0.55)
    // - Studio light arcs smoothly across estimated 3D normals
    p.lightX = 0.10 + s * 0.80;
    p.lightY = 0.22 + Math.sin(ang) * s * 0.12;
    p.lightZ = 0.60;
    p.camX = Math.sin(ang) * s * 0.55;
    p.camY = 0;
    p.camZoom = 1.0;
  } else {
    // light-sweep (strictly closed loop, no linear t jump)
    p.lightX = 0.14 + s * 0.72;
    p.lightY = 0.22 + Math.sin(ang) * s * 0.18;
    p.camX = Math.sin(ang) * s * 0.24;
    p.camZoom = 1.04;
  }
  return p;
}

export async function exportParallaxWebm(
  canvas: HTMLCanvasElement,
  stage: WebGLDepthStage,
  baseParams: RenderParams,
  preset: MotionPreset,
  durationMs = 6000,
  preferredMime?: string
): Promise<{ blob: Blob; size: number; hdr: string; mime: string; ext: 'mp4' | 'webm' }> {
  const chosenMime =
    preferredMime && typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(preferredMime)
      ? preferredMime
      : detectWebmMime();
  if (!chosenMime) throw new Error('Video MediaRecorder unsupported in this browser.');
  const ext: 'mp4' | 'webm' = chosenMime.startsWith('video/mp4') ? 'mp4' : 'webm';
  const safeDuration = Math.max(100, Math.min(15_000, Number.isFinite(durationMs) ? durationMs : 6000));

  let stream: MediaStream | null = null;
  let rec: MediaRecorder | null = null;
  let stopTimer: number | null = null;
  let recError: Error | null = null;

  try {
    // Ensure canvas holds exact closed-loop t=0 BEFORE MediaRecorder captures frame 0
    stage.render(applyMotionFrame(baseParams, preset, 0));
    await new Promise((r) => requestAnimationFrame(r));

    stream = canvas.captureStream(30);
    rec = new MediaRecorder(stream, { mimeType: chosenMime, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    const done = new Promise<Blob>((resolve, reject) => {
      let settled = false;
      const finishResolve = (b: Blob) => {
        if (!settled) {
          settled = true;
          resolve(b);
        }
      };
      const finishReject = (e: Error) => {
        if (!settled) {
          settled = true;
          reject(e);
        }
      };
      rec!.onstop = () => {
        if (recError) {
          finishReject(recError);
        } else {
          finishResolve(new Blob(chunks, { type: chosenMime }));
        }
      };
      rec!.onerror = (ev) => {
        const err = (ev as any).error instanceof Error
          ? (ev as any).error
          : new Error('MediaRecorder encoding failed.');
        recError = err;
        finishReject(err);
      };
      stopTimer = window.setTimeout(() => {
        finishReject(new Error('MediaRecorder stop timed out.'));
      }, safeDuration + 5000);
    });
    done.catch(() => {});

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    rec.start();
    const start = performance.now();
    while (performance.now() - start < safeDuration) {
      if (recError) throw recError;
      if (rec.state === 'inactive') break;
      const t = Math.min(1, (performance.now() - start) / safeDuration);
      stage.render(applyMotionFrame(baseParams, preset, t));
      await new Promise((r) => requestAnimationFrame(r));
    }
    // Explicitly render closing frame t=1.0 (= exact t=0.0) and wait >1 capture frame (33ms) before stopping
    if (rec.state !== 'inactive' && !recError) {
      stage.render(applyMotionFrame(baseParams, preset, 1.0));
      await new Promise((r) => window.setTimeout(r, 45));
      rec.stop();
    }
    const blob = await done;
    if (blob.size === 0) {
      throw new Error('Recorded video was empty (0 bytes).');
    }
    const u8 = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    const hdr = [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { blob, size: blob.size, hdr, mime: chosenMime, ext };
  } finally {
    if (stopTimer !== null) window.clearTimeout(stopTimer);
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    try {
      stage.render(baseParams);
    } catch {}
  }
}
