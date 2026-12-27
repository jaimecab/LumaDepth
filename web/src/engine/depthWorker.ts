/**
 * Background Web Worker running Hugging Face `onnx-community/depth-anything-v2-small`
 * directly in the browser via @huggingface/transformers (WebGPU fp16 with WASM q8 fallback).
 */
import { pipeline, env, RawImage } from '@huggingface/transformers';

env.allowLocalModels = false;
// On non-crossOriginIsolated hosts (e.g. GitHub Pages without COOP/COEP headers),
// SharedArrayBuffer is unavailable so WASM must stay single-threaded.
if (env.backends?.onnx?.wasm) {
  const canThread = Boolean((self as any).crossOriginIsolated);
  env.backends.onnx.wasm.numThreads = canThread
    ? Math.max(1, Math.min(4, self.navigator?.hardwareConcurrency || 2))
    : 1;
}

type WorkerMsg =
  | { type: 'load'; id?: number }
  | { type: 'estimate'; rgba: Uint8ClampedArray; width: number; height: number; id: number };

let depthPipe: any = null;
let pipelinePromise: Promise<any> | null = null;
let activeDevice: 'webgpu' | 'wasm' = 'wasm';

async function detectWebGpu(): Promise<boolean> {
  try {
    const nav = self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
    if (!nav.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function isNetworkError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return /\b(offline|failed to fetch|networkerror|load failed|cors|err_internet|enotfound)\b|\b(?:http|status(?:\s+code)?)\s*[:=]?\s*(?:403|404|5\d{2})\b/i.test(text);
}

async function initPipeline(): Promise<any> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Browser is offline — cannot download Depth Anything V2 weights from Hugging Face.');
  }
  const hasWebGpu = await detectWebGpu();
  activeDevice = hasWebGpu ? 'webgpu' : 'wasm';
  self.postMessage({
    type: 'status',
    phase: 'downloading',
    device: activeDevice,
    message: `Loading Depth Anything V2 Small (${activeDevice.toUpperCase()})...`,
  });

  const progressCb = (p: any) => {
    if (p && typeof p.progress === 'number') {
      self.postMessage({
        type: 'progress',
        device: activeDevice,
        progress: Math.round(p.progress),
        file: p.file || 'model weights',
      });
    }
  };

  try {
    depthPipe = await pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', {
      device: activeDevice,
      dtype: activeDevice === 'webgpu' ? 'fp16' : 'q8',
      progress_callback: progressCb,
    });
  } catch (err) {
    // Do not mislabel network/CORS/offline failures as "WebGPU unavailable"
    if (isNetworkError(err)) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Network/fetch error loading model weights from Hugging Face: ${reason}`);
    }
    // Graceful fallback from WebGPU to WASM if shader compilation / adapter init fails
    if (activeDevice === 'webgpu') {
      const gpuReason = err instanceof Error ? err.message : String(err);
      activeDevice = 'wasm';
      self.postMessage({
        type: 'status',
        phase: 'downloading',
        device: 'wasm',
        message: `WebGPU init failed (${gpuReason.slice(0, 60)}) — falling back to WASM q8...`,
      });
      depthPipe = await pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: progressCb,
      });
    } else {
      const wasmReason = err instanceof Error ? err.message : String(err);
      throw new Error(`WASM init failed: ${wasmReason}`);
    }
  }
  self.postMessage({
    type: 'status',
    phase: 'ready',
    device: activeDevice,
    message: `AI Ready (${activeDevice.toUpperCase()})`,
  });
  return depthPipe;
}

async function ensurePipeline(): Promise<any> {
  if (depthPipe) return depthPipe;
  if (!pipelinePromise) {
    pipelinePromise = initPipeline().catch((err) => {
      pipelinePromise = null;
      throw err;
    });
  }
  return pipelinePromise;
}

self.onmessage = async (ev: MessageEvent<WorkerMsg>) => {
  const msg = ev.data;
  const reqId = typeof msg.id === 'number' ? msg.id : undefined;
  try {
    if (msg.type === 'load') {
      await ensurePipeline();
      return;
    }
    if (msg.type === 'estimate') {
      const pipe = await ensurePipeline();
      self.postMessage({
        type: 'status',
        phase: 'inferring',
        device: activeDevice,
        message: 'Estimating 3D depth map locally...',
      });
      const rawImg = new RawImage(msg.rgba, msg.width, msg.height, 4);
      const output = await pipe(rawImg);
      const depthImg: RawImage = output.depth;
      const resized = await depthImg.resize(msg.width, msg.height);
      const src = resized.data;
      const ch = resized.channels || 1;
      const out = new Uint8ClampedArray(msg.width * msg.height * 4);
      // Normalize to full 0..255 dynamic range (white = closest to camera)
      let minV = Infinity;
      let maxV = -Infinity;
      const count = msg.width * msg.height;
      for (let i = 0; i < count; i++) {
        const v = src[i * ch];
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      const span = Math.max(1e-6, maxV - minV);
      for (let i = 0; i < count; i++) {
        const norm = Math.round(((src[i * ch] - minV) / span) * 255);
        out[i * 4] = norm;
        out[i * 4 + 1] = norm;
        out[i * 4 + 2] = norm;
        out[i * 4 + 3] = 255;
      }
      self.postMessage(
        { type: 'result', id: msg.id, rgba: out, width: msg.width, height: msg.height, device: activeDevice },
        { transfer: [out.buffer] }
      );
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      id: reqId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
