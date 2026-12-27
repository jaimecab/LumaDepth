/**
 * Safe VP9/VP8 WebM 3D Spatial Parallax Video Exporter (MediaRecorder).
 * Includes try/finally cleanup, MediaStream track guarantees, rec.onerror abort,
 * stop timeout, 0-byte blob rejection, and resting-frame restoration.
 */
import type { RenderParams, WebGLDepthStage } from './webglStage';

export type MotionPreset = 'orbit' | 'dolly' | 'breathing' | 'light-sweep';

export function detectWebmMime(): string | null {
  if (typeof window === 'undefined' || !('MediaRecorder' in window)) return null;
  return (
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) || null
  );
}

export async function exportParallaxWebm(
  canvas: HTMLCanvasElement,
  stage: WebGLDepthStage,
  baseParams: RenderParams,
  preset: MotionPreset,
  durationMs = 2400
): Promise<{ blob: Blob; size: number; hdr: string; mime: string }> {
  const mime = detectWebmMime();
  if (!mime) throw new Error('WebM MediaRecorder unsupported in this browser.');
  const safeDuration = Math.max(100, Math.min(15_000, Number.isFinite(durationMs) ? durationMs : 2400));

  let stream: MediaStream | null = null;
  let rec: MediaRecorder | null = null;
  let stopTimer: number | null = null;
  let recError: Error | null = null;

  try {
    stream = canvas.captureStream(30);
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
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
          finishResolve(new Blob(chunks, { type: mime }));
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
    // Prevent unhandled rejection if recError fires mid-loop before `await done`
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
      const ang = t * Math.PI * 2;
      const p: RenderParams = { ...baseParams, showReticle: false };
      if (preset === 'orbit') {
        p.camX = Math.sin(ang) * 0.65;
        p.camY = Math.cos(ang) * 0.35;
        p.camZoom = 1.07;
      } else if (preset === 'dolly') {
        p.camX = Math.sin(ang * 0.5) * 0.2;
        p.camZoom = 1.02 + Math.sin(t * Math.PI) * 0.14;
      } else if (preset === 'breathing') {
        p.camX = Math.sin(ang) * 0.28;
        p.camY = Math.sin(ang * 0.5) * 0.18;
        p.focusZ = 0.25 + Math.sin(t * Math.PI) * 0.6;
        p.camZoom = 1.05;
      } else {
        p.lightX = 0.15 + t * 0.7;
        p.lightY = 0.22 + Math.sin(t * Math.PI) * 0.25;
        p.camX = (t - 0.5) * 0.32;
        p.camZoom = 1.04;
      }
      stage.render(p);
      await new Promise((r) => requestAnimationFrame(r));
    }
    if (rec.state !== 'inactive') rec.stop();
    const blob = await done;
    if (blob.size === 0) {
      throw new Error('Recorded WebM video was empty (0 bytes).');
    }
    const u8 = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    const hdr = [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { blob, size: blob.size, hdr, mime };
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
    // Always restore resting studio frame
    try {
      stage.render(baseParams);
    } catch {}
  }
}
