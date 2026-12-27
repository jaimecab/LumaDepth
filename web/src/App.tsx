import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Download,
  Eye,
  Film,
  Focus,
  ImagePlus,
  Layers,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Type,
  Wind,
} from 'lucide-react';
import { downsampleDepthToGrid, generateWatertightReliefStl } from '../../shared/stlKernel.mjs';
import { createShowcaseScenes, type ShowcaseScene } from './engine/sampleScenes';
import {
  renderTypographyTexture,
  WebGLDepthStage,
  type AspectMode,
  type RenderParams,
  type ViewMode,
} from './engine/webglStage';
import {
  applyMotionFrame,
  detectMp4Mime,
  detectWebmMime,
  exportParallaxWebm,
  type MotionPreset,
} from './engine/webmExporter';

type ControlTab = 'light' | 'optics' | 'type' | 'export';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB upload safety guard
const TAB_IDS: readonly ControlTab[] = ['light', 'optics', 'type', 'export'];

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const expanded = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return [1, 1, 1];
  const n = parseInt(expanded, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function computeExportSize(imgW: number, imgH: number, aspectMode: AspectMode): { width: number; height: number } {
  if (aspectMode === 'vertical') return { width: 720, height: 1280 };
  if (aspectMode === 'square') return { width: 960, height: 960 };
  return { width: imgW, height: imgH };
}

function sampleDepthAtScreenUv(
  depthRgba: Uint8ClampedArray,
  width: number,
  height: number,
  screenX: number,
  screenY: number,
  camX: number,
  camY: number,
  camZoom: number,
  parallaxStrength: number,
  focusZ: number
): number {
  const readD = (u: number, v: number) => {
    const cu = Math.min(0.998, Math.max(0.002, u));
    const cv = Math.min(0.998, Math.max(0.002, v));
    const sx = Math.min(width - 1, Math.floor(cu * width));
    const sy = Math.min(height - 1, Math.floor(cv * height));
    return depthRgba[(sy * width + sx) * 4] / 255;
  };
  const cx = (screenX - 0.5) / Math.max(1, camZoom) + 0.5;
  const cy = (screenY - 0.5) / Math.max(1, camZoom) + 0.5;
  const d0 = readD(cx, cy);
  const u1 = cx - camX * (d0 - focusZ) * parallaxStrength;
  const v1 = cy - camY * (d0 - focusZ) * parallaxStrength;
  const d1 = readD(u1, v1);
  const u2 = cx - camX * (d1 - focusZ) * parallaxStrength;
  const v2 = cy - camY * (d1 - focusZ) * parallaxStrength;
  return readD(u2, v2);
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<WebGLDepthStage | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const activeJobIdRef = useRef<number>(0);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const depthInputRef = useRef<HTMLInputElement | null>(null);
  const animRef = useRef<number | null>(null);
  const reticleTimerRef = useRef<number | null>(null);
  const currentParamsRef = useRef<RenderParams | null>(null);

  const scenes = useMemo(() => createShowcaseScenes(), []);
  const urlInit = useMemo(() => {
    if (typeof window === 'undefined') return { scene: null as string | null, product: false };
    const sp = new URLSearchParams(window.location.search);
    return {
      scene: sp.get('scene'),
      product: sp.get('mode') === 'product',
    };
  }, []);
  const initialScene = useMemo(
    () => scenes.find((s) => s.id === urlInit.scene) || scenes[0],
    [scenes, urlInit.scene]
  );

  const [activeSceneId, setActiveSceneId] = useState<string>(initialScene.id);
  const [colorCanvas, setColorCanvas] = useState<HTMLCanvasElement>(initialScene.colorCanvas);
  const [depthCanvas, setDepthCanvas] = useState<HTMLCanvasElement>(initialScene.depthCanvas);
  const [depthRgba, setDepthRgba] = useState<Uint8ClampedArray>(initialScene.depthRgba);
  const [imgSize, setImgSize] = useState<{ width: number; height: number }>({
    width: initialScene.width,
    height: initialScene.height,
  });
  const [renderVersion, setRenderVersion] = useState<number>(0);
  const [dragOver, setDragOver] = useState<boolean>(false);
  const [glWarning, setGlWarning] = useState<string | null>(null);

  // Version A (3D Studio) vs Version B (Product-Safe / Label Guard)
  const [productSafe, setProductSafe] = useState<boolean>(urlInit.product);
  const [protectX0, setProtectX0] = useState<number>(0.18);
  const [protectY0, setProtectY0] = useState<number>(0.42);
  const [protectX1, setProtectX1] = useState<number>(0.82);
  const [protectY1, setProtectY1] = useState<number>(0.82);
  const [protectFeather, setProtectFeather] = useState<number>(0.04);
  const [showProtectOverlay, setShowProtectOverlay] = useState<boolean>(true);
  const [aspectMode, setAspectMode] = useState<AspectMode>('original');
  const [exportDurationMs, setExportDurationMs] = useState<number>(6000);

  // UI & studio parameters
  const [tab, setTab] = useState<ControlTab>('light');
  const [viewMode, setViewMode] = useState<ViewMode>('studio');
  const [splitX, setSplitX] = useState<number>(0.5);
  const [camX, setCamX] = useState<number>(0.18);
  const [camY, setCamY] = useState<number>(-0.08);
  const [camZoom, setCamZoom] = useState<number>(urlInit.product ? 1.0 : 1.04);
  const [parallaxStrength, setParallaxStrength] = useState<number>(urlInit.product ? 0.036 : 0.032);
  const [focusZ, setFocusZ] = useState<number>(initialScene.defaultFocusZ);
  const [aperture, setAperture] = useState<number>(urlInit.product ? 0.45 : 0.55);

  const [lightX, setLightX] = useState<number>(initialScene.defaultLight.x);
  const [lightY, setLightY] = useState<number>(initialScene.defaultLight.y);
  const [lightZ, setLightZ] = useState<number>(0.68);
  const [lightColorHex, setLightColorHex] = useState<string>(initialScene.defaultLight.color);
  const [lightIntensity, setLightIntensity] = useState<number>(0.85);
  const [ambient, setAmbient] = useState<number>(0.62);
  const [specular, setSpecular] = useState<number>(0.45);
  const [rimIntensity, setRimIntensity] = useState<number>(urlInit.product ? 0.45 : 0.7);
  const [normalStrength, setNormalStrength] = useState<number>(2.8);

  const [mistDensity, setMistDensity] = useState<number>(urlInit.product ? 0.08 : 0.22);
  const [mistColorHex, setMistColorHex] = useState<string>('#1e293b');

  const [textEnabled, setTextEnabled] = useState<boolean>(!urlInit.product);
  const [textValue, setTextValue] = useState<string>(initialScene.defaultText);
  const [textZ, setTextZ] = useState<number>(initialScene.defaultTextZ);
  const [textSize, setTextSize] = useState<number>(28);
  const [textY, setTextY] = useState<number>(42);
  const [textColor, setTextColor] = useState<string>('#fff7ed');
  const [textOpacity, setTextOpacity] = useState<number>(0.94);

  // Exports
  const [motionPreset, setMotionPreset] = useState<MotionPreset>(urlInit.product ? 'product-sweep' : 'orbit');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [stlWidthMm, setStlWidthMm] = useState<number>(120);
  const [stlReliefMm, setStlReliefMm] = useState<number>(6.0);
  const [stlInvert, setStlInvert] = useState<boolean>(false);

  const [draggingLight, setDraggingLight] = useState<boolean>(false);
  const [reticle, setReticle] = useState<{ show: boolean; x: number; y: number }>({
    show: false,
    x: 0.5,
    y: 0.5,
  });

  const [aiStatus, setAiStatus] = useState<string>(
    'Demo depth map (instant) · Open your photo for on-device AI depth'
  );
  const [aiProgress, setAiProgress] = useState<number | null>(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>(
    urlInit.product
      ? 'Product-Safe active — label stays locked & crisp while studio light sweeps'
      : 'Drag glowing amber orb to move light · Try Product-Safe for packaging labels'
  );

  const webmMime = useMemo(() => detectWebmMime(), []);
  const mp4Mime = useMemo(() => detectMp4Mime(), []);
  const canvasSize = useMemo(
    () => computeExportSize(imgSize.width, imgSize.height, aspectMode),
    [imgSize.width, imgSize.height, aspectMode]
  );

  // Build WebGL2 stage once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new WebGLDepthStage(canvas, (lost, msg) => {
      setGlWarning(lost ? msg || 'WebGL2 context lost' : null);
      if (msg) setStatusMsg(msg);
    });
    if (!stage.isWebGL2) {
      setGlWarning(stage.lastError || 'WebGL2 unavailable — showing 2D preview fallback.');
    }
    stageRef.current = stage;
    stage.setColorSource(colorCanvas);
    stage.setDepthSource(depthCanvas);

    const onBlur = () => setDraggingLight(false);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      if (animRef.current) cancelAnimationFrame(animRef.current);
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      if (reticleTimerRef.current) window.clearTimeout(reticleTimerRef.current);
      stage.dispose();
      stageRef.current = null;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = canvasSize.width;
      canvas.height = canvasSize.height;
    }
    stageRef.current?.setColorSource(colorCanvas);
    setRenderVersion((v) => v + 1);
  }, [colorCanvas, canvasSize.width, canvasSize.height]);

  useEffect(() => {
    stageRef.current?.setDepthSource(depthCanvas);
    setRenderVersion((v) => v + 1);
  }, [depthCanvas]);

  useEffect(() => {
    const texCanvas = renderTypographyTexture(
      imgSize.width,
      imgSize.height,
      textValue,
      textSize,
      textY,
      textColor
    );
    stageRef.current?.setTextSource(texCanvas);
    setRenderVersion((v) => v + 1);
  }, [imgSize, textValue, textSize, textY, textColor]);

  const currentParams: RenderParams = useMemo(
    () => ({
      camX,
      camY,
      camZoom,
      parallaxStrength,
      focusZ,
      aperture,
      lightX,
      lightY,
      lightZ,
      lightColor: hexToRgb01(lightColorHex),
      lightIntensity,
      ambient,
      specular,
      rimIntensity,
      normalStrength,
      mistDensity,
      mistColor: hexToRgb01(mistColorHex),
      textEnabled,
      textZ,
      textOpacity,
      viewMode,
      splitX,
      showReticle: reticle.show,
      reticleX: reticle.x,
      reticleY: reticle.y,
      productSafe,
      protectRect: [
        Math.min(protectX0, protectX1 - 0.04),
        Math.min(protectY0, protectY1 - 0.04),
        Math.max(protectX1, protectX0 + 0.04),
        Math.max(protectY1, protectY0 + 0.04),
      ],
      protectFeather,
      showProtectOverlay,
    }),
    [
      camX, camY, camZoom, parallaxStrength, focusZ, aperture,
      lightX, lightY, lightZ, lightColorHex, lightIntensity, ambient,
      specular, rimIntensity, normalStrength, mistDensity, mistColorHex,
      textEnabled, textZ, textOpacity, viewMode, splitX, reticle,
      productSafe, protectX0, protectY0, protectX1, protectY1, protectFeather, showProtectOverlay,
    ]
  );

  currentParamsRef.current = currentParams;

  useEffect(() => {
    if (!isPlaying && !isRecording) {
      stageRef.current?.render(currentParams);
    }
  }, [currentParams, renderVersion, isPlaying, isRecording]);

  useEffect(() => {
    if (!isPlaying) {
      if (animRef.current) cancelAnimationFrame(animRef.current);
      animRef.current = null;
      return;
    }
    const t0 = performance.now();
    const loopMs = motionPreset === 'product-sweep' ? 6000 : 3200;
    const tick = () => {
      const base = currentParamsRef.current;
      if (base) {
        const t = ((performance.now() - t0) % loopMs) / loopMs;
        stageRef.current?.render(applyMotionFrame(base, motionPreset, t));
      }
      animRef.current = requestAnimationFrame(tick);
    };
    animRef.current = requestAnimationFrame(tick);
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [isPlaying, motionPreset]);

  // Dev-only smoke hooks (stripped from production builds)
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as any).__lumadepth = {
      isWebGL2: () => Boolean(stageRef.current?.isWebGL2),
    };
    return () => {
      delete (window as any).__lumadepth;
    };
  }, []);

  const toggleProductSafe = (enable: boolean) => {
    setProductSafe(enable);
    if (enable) {
      setMotionPreset('product-sweep');
      setCamZoom(1.0);
      setParallaxStrength(0.036);
      setAperture(0.45);
      setRimIntensity(0.45);
      setMistDensity(0.06);
      setTextEnabled(false);
      setStatusMsg('Product-Safe ON — label stays locked & crisp while background shifts with AI depth');
    } else {
      setMotionPreset('orbit');
      setCamZoom(1.04);
      setParallaxStrength(0.032);
      setAperture(0.55);
      setRimIntensity(0.7);
      setTextEnabled(true);
      setStatusMsg('3D Studio ON — full parallax warp, bokeh & Z-depth typography enabled');
    }
  };

  const loadScene = useCallback((scene: ShowcaseScene) => {
    activeJobIdRef.current += 1;
    setAiBusy(false);
    setAiProgress(null);
    setIsPlaying(false);
    setActiveSceneId(scene.id);
    setColorCanvas(scene.colorCanvas);
    setDepthCanvas(scene.depthCanvas);
    setDepthRgba(scene.depthRgba);
    setImgSize({ width: scene.width, height: scene.height });
    setTextValue(scene.defaultText);
    setTextZ(scene.defaultTextZ);
    setFocusZ(scene.defaultFocusZ);
    setLightX(scene.defaultLight.x);
    setLightY(scene.defaultLight.y);
    setLightColorHex(scene.defaultLight.color);
    setAiStatus(`Precomputed demo depth loaded ("${scene.label}") · no model download needed`);
    setStatusMsg('Drag glowing amber orb to move light · Click photo to refocus');
  }, []);

  const ensureWorker = () => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL('./engine/depthWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (msg.type === 'status') {
        setAiStatus(msg.message);
        if (msg.phase === 'ready') setAiProgress(null);
      } else if (msg.type === 'progress') {
        setAiProgress(msg.progress);
        setAiStatus(`Downloading Depth Anything V2 (${msg.device.toUpperCase()}): ${msg.progress}%`);
      } else if (msg.type === 'result') {
        if (msg.id !== activeJobIdRef.current) return;
        const dc = document.createElement('canvas');
        dc.width = msg.width;
        dc.height = msg.height;
        const dctx = dc.getContext('2d')!;
        const imgData = new ImageData(new Uint8ClampedArray(msg.rgba), msg.width, msg.height);
        dctx.putImageData(imgData, 0, 0);
        setDepthCanvas(dc);
        setDepthRgba(imgData.data);
        setAiBusy(false);
        setAiProgress(null);
        setAiStatus(`AI depth map ready (${msg.device.toUpperCase()} · photo stayed local)`);
        setStatusMsg('AI depth ready — switch Product-Safe or 3D Studio, drag light orb, or export');
      } else if (msg.type === 'error') {
        if (typeof msg.id === 'number' && msg.id !== activeJobIdRef.current) return;
        setAiBusy(false);
        setAiProgress(null);
        setAiStatus(`AI fallback: ${msg.message} (load a grayscale depth map PNG or retry)`);
      }
    };
    worker.onerror = (ev) => {
      setAiBusy(false);
      setAiProgress(null);
      setAiStatus(`AI worker error: ${ev.message || 'failed to run'} (load a custom depth map or retry)`);
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };
    worker.onmessageerror = () => {
      setAiBusy(false);
      setAiProgress(null);
      setAiStatus('AI worker sent an unreadable message (load a custom depth map or retry)');
    };
    workerRef.current = worker;
    return worker;
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (isRecording) return;
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatusMsg(`Image too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Max allowed is 25 MB.`);
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Could not decode image'));
        img.src = url;
      });
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const tw = Math.max(64, Math.round(img.naturalWidth * scale));
      const th = Math.max(64, Math.round(img.naturalHeight * scale));
      const cc = document.createElement('canvas');
      cc.width = tw;
      cc.height = th;
      const ctx = cc.getContext('2d')!;
      ctx.drawImage(img, 0, 0, tw, th);
      const rgba = ctx.getImageData(0, 0, tw, th).data;

      const dc = document.createElement('canvas');
      dc.width = tw;
      dc.height = th;
      const dctx = dc.getContext('2d')!;
      const dImg = dctx.createImageData(tw, th);
      for (let i = 0; i < tw * th; i++) {
        const lum = Math.round(rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114);
        dImg.data[i * 4] = lum;
        dImg.data[i * 4 + 1] = lum;
        dImg.data[i * 4 + 2] = lum;
        dImg.data[i * 4 + 3] = 255;
      }
      dctx.putImageData(dImg, 0, 0);

      setIsPlaying(false);
      setActiveSceneId('custom');
      setColorCanvas(cc);
      setDepthCanvas(dc);
      setDepthRgba(dImg.data);
      setImgSize({ width: tw, height: th });

      const jobId = activeJobIdRef.current + 1;
      activeJobIdRef.current = jobId;
      setAiBusy(true);
      const copy = new Uint8ClampedArray(rgba);
      ensureWorker().postMessage({ type: 'estimate', rgba: copy, width: tw, height: th, id: jobId }, [copy.buffer]);
    } catch (err) {
      setStatusMsg(`Image load error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleDepthFile = async (file: File | undefined) => {
    if (isRecording) return;
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatusMsg(`Depth map too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Max allowed is 25 MB.`);
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Invalid or corrupt depth map image'));
        img.src = url;
      });
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        throw new Error('Depth map has zero dimensions');
      }
      activeJobIdRef.current += 1;
      setAiBusy(false);
      setAiProgress(null);

      const dc = document.createElement('canvas');
      dc.width = imgSize.width;
      dc.height = imgSize.height;
      const ctx = dc.getContext('2d')!;
      ctx.drawImage(img, 0, 0, imgSize.width, imgSize.height);
      const imgData = ctx.getImageData(0, 0, imgSize.width, imgSize.height);
      setDepthCanvas(dc);
      setDepthRgba(imgData.data);
      setAiStatus(`Custom depth map loaded: ${file.name}`);
      setStatusMsg('Custom depth map applied');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAiStatus(`Depth map load failed: ${msg}`);
      setStatusMsg(`Depth map error: ${msg}`);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const focusAtUv = (nx: number, ny: number) => {
    const sampledZ = sampleDepthAtScreenUv(
      depthRgba,
      imgSize.width,
      imgSize.height,
      nx,
      ny,
      camX,
      camY,
      camZoom,
      productSafe ? Math.min(parallaxStrength, 0.008) : parallaxStrength,
      focusZ
    );
    setFocusZ(Number(sampledZ.toFixed(2)));
    setReticle({ show: true, x: nx, y: ny });
    if (reticleTimerRef.current) window.clearTimeout(reticleTimerRef.current);
    reticleTimerRef.current = window.setTimeout(() => {
      setReticle((r) => ({ ...r, show: false }));
    }, 1100);
    setStatusMsg(`Refocused focal plane to depth Z = ${sampledZ.toFixed(2)}`);
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (draggingLight) return;
    const box = stageBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const sx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const sy = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    // Invert contain-fit mapping in 1:1 / 9:16 modes so click-to-focus hits the true image pixel
    const canvasAspect = canvasSize.width / Math.max(1, canvasSize.height);
    const imgAspect = imgSize.width / Math.max(1, imgSize.height);
    const scaleX = canvasAspect > imgAspect ? canvasAspect / imgAspect : 1.0;
    const scaleY = canvasAspect > imgAspect ? 1.0 : imgAspect / canvasAspect;
    const nx = (sx - 0.5) * scaleX + 0.5;
    const ny = (sy - 0.5) * scaleY + 0.5;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
    focusAtUv(nx, ny);
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const step = e.shiftKey ? 0.1 : 0.04;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const nx = Math.min(1, Math.max(0, reticle.x + (e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0)));
      const ny = Math.min(1, Math.max(0, reticle.y + (e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0)));
      focusAtUv(nx, ny);
    }
  };

  const handleOrbKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 0.1 : 0.04;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setLightX((v) => Math.max(0, v - step)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setLightX((v) => Math.min(1, v + step)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setLightY((v) => Math.max(0, v - step)); }
    if (e.key === 'ArrowDown') { e.preventDefault(); setLightY((v) => Math.min(1, v + step)); }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingLight || !stageBoxRef.current) return;
    const rect = stageBoxRef.current.getBoundingClientRect();
    const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setLightX(nx);
    setLightY(ny);
  };

  const handleExportPng = () => {
    const c = canvasRef.current;
    if (!c) return;
    stageRef.current?.render({ ...currentParams, showReticle: false, showProtectOverlay: false });
    c.toBlob((blob) => {
      if (!blob) {
        setStatusMsg('PNG export failed (browser returned an empty image).');
        return;
      }
      downloadBlob(blob, `lumadepth-${activeSceneId}-${aspectMode}.png`);
      setStatusMsg(`Exported crisp ${canvasSize.width}×${canvasSize.height} PNG`);
    }, 'image/png');
  };

  const handleExportVideo = async (mimeOverride?: string) => {
    const targetMime = mimeOverride || webmMime;
    if (!canvasRef.current || !stageRef.current || !targetMime || isRecording) return;
    setIsPlaying(false);
    setIsRecording(true);
    const secs = (exportDurationMs / 1000).toFixed(1);
    const isMp4 = targetMime.startsWith('video/mp4');
    setStatusMsg(`Recording ${secs}s ${motionPreset} clip (${canvasSize.width}×${canvasSize.height}, ${targetMime})...`);
    try {
      const res = await exportParallaxWebm(
        canvasRef.current,
        stageRef.current,
        currentParams,
        motionPreset,
        exportDurationMs,
        targetMime
      );
      downloadBlob(res.blob, `lumadepth-${activeSceneId}-${productSafe ? 'safe' : 'studio'}-${aspectMode}.${res.ext}`);
      setStatusMsg(`Exported ${isMp4 ? 'MP4' : 'WebM'}: ${Math.round(res.size / 1024)} KB (HDR ${res.hdr})`);
    } catch (err) {
      setStatusMsg(`Video export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsRecording(false);
    }
  };

  const handleExportStl = () => {
    try {
      const ds = downsampleDepthToGrid(depthRgba, imgSize.width, imgSize.height, 140);
      const stl = generateWatertightReliefStl(ds.grid, ds.width, ds.height, {
        widthMm: stlWidthMm,
        baseMm: stlInvert ? 0.8 : 1.6,
        reliefMm: stlReliefMm,
        invert: stlInvert,
        headerLabel: `LumaDepth ${activeSceneId} ${stlInvert ? 'Lithophane' : 'Relief'}`,
      });
      downloadBlob(
        new Blob([stl.buffer], { type: 'application/octet-stream' }),
        `lumadepth-${activeSceneId}${stlInvert ? '-lithophane' : '-relief'}.stl`
      );
      setStatusMsg(
        `Exported watertight STL: ${stl.triCount.toLocaleString()} tris · ${Math.round(stl.byteLength / 1024)} KB (${stl.dimensionsMm.width}×${stl.dimensionsMm.height}×${stl.dimensionsMm.maxDepth} mm)`
      );
    } catch (err) {
      setStatusMsg(`STL export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_IDS.indexOf(tab);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setTab(TAB_IDS[(idx + 1) % TAB_IDS.length]);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setTab(TAB_IDS[(idx - 1 + TAB_IDS.length) % TAB_IDS.length]);
    }
  };

  return (
    <div
      className={`flex min-h-screen flex-col bg-[#0b0b0d] text-zinc-100 transition ${
        dragOver ? 'ring-2 ring-inset ring-amber-400' : ''
      }`}
      onPointerUp={() => setDraggingLight(false)}
      onPointerCancel={() => setDraggingLight(false)}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void handlePhotoFile(e.dataTransfer.files[0]);
      }}
    >
      {/* Clean 8-second Hero Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#101014] px-3 py-2 sm:gap-3 sm:px-5 sm:py-2.5">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-amber-400 to-orange-600 text-zinc-950 shadow-lg shadow-amber-500/20">
            <Sun className="h-4 w-4 stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white">LumaDepth</h1>
            <p className="hidden text-[11px] text-zinc-400 sm:block">
              Relight photos locally — protect product labels or explore 3D depth
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {scenes.map((sc) => (
            <button
              key={sc.id}
              type="button"
              disabled={isRecording}
              onClick={() => loadScene(sc)}
              className={`rounded border px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 sm:px-2.5 ${
                activeSceneId === sc.id
                  ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
              }`}
            >
              {sc.label}
            </button>
          ))}
          <button
            type="button"
            disabled={isRecording}
            onClick={() => photoInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-40 sm:px-3"
          >
            <ImagePlus className="h-3.5 w-3.5" /> Use Your Photo
          </button>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            aria-label="Open photo for local AI depth estimation"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = '';
              void handlePhotoFile(f);
            }}
          />
          <input
            ref={depthInputRef}
            type="file"
            accept="image/*"
            aria-label="Load custom grayscale depth map"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = '';
              void handleDepthFile(f);
            }}
          />
        </div>
      </header>

      {glWarning && (
        <div
          role="alert"
          className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-1.5 text-center font-mono text-[11px] text-amber-200"
        >
          {glWarning}
        </div>
      )}

      {/* Main Studio Grid */}
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[1fr_340px]">
        <main className="flex flex-col items-center justify-center gap-2.5 p-3 sm:gap-3 sm:p-5">
          {/* Primary Mode & View Bar */}
          <div className="flex w-full max-w-[920px] flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* A vs B Mode Toggle */}
              <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]" role="group" aria-label="Animation mode">
                <button
                  type="button"
                  aria-pressed={!productSafe}
                  onClick={() => toggleProductSafe(false)}
                  className={`rounded px-2.5 py-1 font-medium transition ${
                    !productSafe ? 'bg-amber-500/20 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  3D Studio
                </button>
                <button
                  type="button"
                  aria-pressed={productSafe}
                  onClick={() => toggleProductSafe(true)}
                  className={`flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
                    productSafe ? 'bg-emerald-500/20 text-emerald-200' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" /> Product-Safe
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]" role="group" aria-label="Viewport mode">
                {([
                  ['studio', 'Studio', Eye],
                  ['split', 'Split', Layers],
                  ['depth', 'Depth', Focus],
                  ['normals', 'Normals', Box],
                ] as const).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={viewMode === m}
                    onClick={() => setViewMode(m)}
                    className={`flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                      viewMode === m ? 'bg-amber-500/20 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Icon className="h-3 w-3" /> {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
              {viewMode === 'split' && (
                <label className="flex items-center gap-1.5">
                  <span>Split</span>
                  <input
                    type="range"
                    aria-label="Before and after split divider"
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    value={splitX}
                    onChange={(e) => setSplitX(Number(e.target.value))}
                    className="w-20"
                  />
                </label>
              )}
              <button
                type="button"
                disabled={isRecording}
                aria-pressed={isPlaying}
                onClick={() => setIsPlaying((p) => !p)}
                className="flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:border-amber-400/60 disabled:opacity-40"
              >
                {isPlaying ? <Square className="h-3 w-3 text-amber-400" /> : <Play className="h-3 w-3 text-amber-400" />}
                {isPlaying ? 'Stop' : 'Preview'}
              </button>
            </div>
          </div>

          {/* Canvas Stage + Draggable Light Orb */}
          <div
            ref={stageBoxRef}
            tabIndex={0}
            aria-label="Interactive depth viewport. Click or press arrow keys to move the focal plane."
            onClick={handleStageClick}
            onKeyDown={handleStageKeyDown}
            onPointerMove={handlePointerMove}
            className={`relative w-full touch-none cursor-crosshair select-none overflow-hidden rounded-xl border border-zinc-800 bg-black shadow-2xl shadow-black/80 focus:outline-none focus:ring-2 focus:ring-amber-400/60 ${
              aspectMode === 'vertical' ? 'max-w-[400px]' : aspectMode === 'square' ? 'max-w-[560px]' : 'max-w-[920px]'
            }`}
          >
            <canvas
              ref={canvasRef}
              width={canvasSize.width}
              height={canvasSize.height}
              className="block h-auto w-full"
            />

            {viewMode !== 'depth' && viewMode !== 'normals' && (
              <button
                type="button"
                aria-label="Virtual studio light position. Drag or press arrow keys to move."
                onKeyDown={handleOrbKeyDown}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDraggingLight(true);
                }}
                onPointerUp={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  setDraggingLight(false);
                }}
                onPointerCancel={() => setDraggingLight(false)}
                onClick={(e) => e.stopPropagation()}
                style={{ left: `${lightX * 100}%`, top: `${lightY * 100}%` }}
                className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab items-center justify-center rounded-full focus:outline-none focus:ring-2 focus:ring-white/80 active:cursor-grabbing"
                title="Drag or use arrow keys to move studio light"
              >
                <span
                  aria-hidden="true"
                  className="block h-7 w-7 rounded-full border-2 border-white/85"
                  style={{
                    background: `radial-gradient(circle, #ffffff 0%, ${lightColorHex} 55%, transparent 100%)`,
                    boxShadow: `0 0 22px 6px ${lightColorHex}99`,
                  }}
                />
              </button>
            )}
          </div>

          <div
            aria-live="polite"
            className="flex w-full max-w-[920px] flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
          >
            <span className="text-amber-300">{statusMsg}</span>
            <span className="flex items-center gap-1.5 text-zinc-400">
              <Sparkles className="h-3 w-3 text-sky-400" />
              {aiStatus}
              {aiProgress !== null && <span className="text-sky-300">({aiProgress}%)</span>}
              {aiBusy && <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-amber-400" />}
            </span>
          </div>
        </main>

        {/* Right Control Deck */}
        <aside className="flex flex-col border-t border-zinc-800/90 bg-[#101014] lg:border-l lg:border-t-0">
          <div
            className="grid grid-cols-4 border-b border-zinc-800 text-[11px] font-semibold"
            role="tablist"
            aria-label="Studio controls"
            onKeyDown={handleTabKeyDown}
          >
            {([
              ['light', 'Light', Sun],
              ['optics', productSafe ? 'Guard' : 'Optics', productSafe ? ShieldCheck : Focus],
              ['type', 'Z-Type', Type],
              ['export', 'Export', Download],
            ] as const).map(([id, label, Icon]) => (
              <button
                key={id}
                id={`tab-${id}`}
                type="button"
                role="tab"
                aria-selected={tab === id}
                aria-controls={`panel-${id}`}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}
                className={`flex flex-col items-center gap-1 border-b-2 py-2.5 transition ${
                  tab === id
                    ? 'border-amber-400 bg-amber-500/5 text-amber-300'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          <div
            id={`panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`tab-${tab}`}
            className="flex-1 space-y-4 overflow-y-auto p-4 text-xs"
          >
            {tab === 'light' && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">Key Light Color</span>
                  <input type="color" aria-label="Key light color" value={lightColorHex} onChange={(e) => setLightColorHex(e.target.value)} className="h-6 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent" />
                </div>
                <Slider label="Key Intensity" value={lightIntensity} min={0} max={2.2} step={0.05} fmt={(v) => `${v.toFixed(2)}×`} onChange={setLightIntensity} />
                <Slider label="Light Depth (Z)" value={lightZ} min={0.15} max={1.2} step={0.05} fmt={(v) => v.toFixed(2)} onChange={setLightZ} />
                <Slider label="Ambient Fill" value={ambient} min={0.15} max={1.2} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setAmbient} />
                <Slider label="Specular Gloss" value={specular} min={0} max={1.5} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setSpecular} />
                <Slider label="Rim Backlight" value={rimIntensity} min={0} max={1.5} step={0.05} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setRimIntensity} />
                <Slider label="Estimated Relief" value={normalStrength} min={1} max={12} step={0.5} fmt={(v) => v.toFixed(1)} onChange={setNormalStrength} />
                <div className="space-y-2.5 border-t border-zinc-800 pt-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                      <Wind className="h-3 w-3 text-sky-400" /> Depth Mist
                    </span>
                    <input type="color" aria-label="Atmospheric mist color" value={mistColorHex} onChange={(e) => setMistColorHex(e.target.value)} className="h-5 w-8 cursor-pointer rounded border border-zinc-700 bg-transparent" />
                  </div>
                  <Slider label="Mist Density" value={mistDensity} min={0} max={1} step={0.02} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setMistDensity} />
                </div>
              </div>
            )}

            {tab === 'optics' && (
              <div className="space-y-3.5">
                {productSafe && (
                  <div className="space-y-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/5 p-3">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" /> Label Guard Region
                      </span>
                      <label className="flex cursor-pointer items-center gap-1 text-[10.5px] text-zinc-300">
                        <input type="checkbox" checked={showProtectOverlay} onChange={(e) => setShowProtectOverlay(e.target.checked)} className="accent-emerald-400" />
                        Guide
                      </label>
                    </div>
                    <p className="text-[10.5px] text-zinc-400">
                      Inside this box: parallax warp = 0, bokeh locked sharp, softer specular. Guide hides automatically on export.
                    </p>
                    <Slider label="Guard Left" value={protectX0} min={0} max={0.9} step={0.01} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProtectX0(Math.min(v, protectX1 - 0.04))} />
                    <Slider label="Guard Right" value={protectX1} min={0.1} max={1} step={0.01} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProtectX1(Math.max(v, protectX0 + 0.04))} />
                    <Slider label="Guard Top" value={protectY0} min={0} max={0.9} step={0.01} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProtectY0(Math.min(v, protectY1 - 0.04))} />
                    <Slider label="Guard Bottom" value={protectY1} min={0.1} max={1} step={0.01} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setProtectY1(Math.max(v, protectY0 + 0.04))} />
                    <Slider label="Edge Feather" value={protectFeather} min={0.01} max={0.12} step={0.005} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setProtectFeather} />
                  </div>
                )}
                <Slider label="Focal Plane (Z)" value={focusZ} min={0} max={1} step={0.01} fmt={(v) => v.toFixed(2)} onChange={setFocusZ} />
                <Slider label="Bokeh Aperture" value={aperture} min={0} max={1} step={0.02} fmt={(v) => `f/${(8 - v * 6.8).toFixed(1)}`} onChange={setAperture} />
                <div className="space-y-3 border-t border-zinc-800 pt-3">
                  <Slider label="Parallax Depth" value={parallaxStrength} min={0} max={0.06} step={0.002} fmt={(v) => v.toFixed(3)} onChange={setParallaxStrength} />
                  <Slider label="Camera Yaw (X)" value={camX} min={-1} max={1} step={0.02} fmt={(v) => v.toFixed(2)} onChange={setCamX} />
                  <Slider label="Camera Pitch (Y)" value={camY} min={-1} max={1} step={0.02} fmt={(v) => v.toFixed(2)} onChange={setCamY} />
                  <Slider label="Zoom" value={camZoom} min={1} max={1.2} step={0.01} fmt={(v) => `${v.toFixed(2)}×`} onChange={setCamZoom} />
                </div>
                <button
                  type="button"
                  disabled={isRecording}
                  onClick={() => depthInputRef.current?.click()}
                  className="w-full rounded border border-zinc-700 bg-zinc-900 py-2 text-[11px] font-semibold text-zinc-200 hover:border-sky-400/60 disabled:opacity-40"
                >
                  Load Custom Grayscale Depth Map
                </button>
              </div>
            )}

            {tab === 'type' && (
              <div className="space-y-3.5">
                {productSafe && (
                  <p className="rounded border border-amber-500/35 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                    Z-Type overlay is paused in Product-Safe mode to keep product labels uncluttered. Switch to 3D Studio to enable.
                  </p>
                )}
                <label className={`flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2 ${productSafe ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
                  <span className="font-medium text-zinc-200">Enable Z-Depth Text</span>
                  <input type="checkbox" disabled={productSafe} checked={textEnabled} onChange={(e) => setTextEnabled(e.target.checked)} className="accent-amber-400" />
                </label>
                <div>
                  <label htmlFor="editorial-text-input" className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                    Editorial Text
                  </label>
                  <input
                    id="editorial-text-input"
                    type="text"
                    value={textValue}
                    onChange={(e) => setTextValue(e.target.value)}
                    className="w-full rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <Slider label="Z-Depth Layer" value={textZ} min={0} max={1} step={0.01} fmt={(v) => v.toFixed(2)} onChange={setTextZ} />
                <Slider label="Font Size" value={textSize} min={10} max={48} step={1} fmt={(v) => `${v}%`} onChange={setTextSize} />
                <Slider label="Vertical Pos" value={textY} min={10} max={90} step={1} fmt={(v) => `${v}%`} onChange={setTextY} />
                <Slider label="Opacity" value={textOpacity} min={0.1} max={1} step={0.02} fmt={(v) => `${Math.round(v * 100)}%`} onChange={setTextOpacity} />
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">Text Color</span>
                  <input type="color" aria-label="Typography color" value={textColor} onChange={(e) => setTextColor(e.target.value)} className="h-6 w-10 cursor-pointer rounded border border-zinc-700 bg-transparent" />
                </div>
              </div>
            )}

            {tab === 'export' && (
              <div className="space-y-4">
                <div className="space-y-2.5 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-amber-300">
                    <Film className="h-3.5 w-3.5" /> Video Export ({mp4Mime && webmMime ? '.MP4 / .WebM' : mp4Mime ? '.MP4' : '.WebM'})
                  </div>
                  <div className="grid grid-cols-3 gap-1" role="group" aria-label="Aspect ratio">
                    {([
                      ['original', 'Original'],
                      ['square', '1:1 Square'],
                      ['vertical', '9:16 Vert'],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        disabled={isRecording}
                        aria-pressed={aspectMode === id}
                        onClick={() => setAspectMode(id)}
                        className={`rounded border px-1.5 py-1 text-[10.5px] font-medium disabled:opacity-40 ${
                          aspectMode === id
                            ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      ['product-sweep', 'Light Sweep (6s)'],
                      ['orbit', '3D Orbit'],
                      ['dolly', 'Dolly Zoom'],
                      ['breathing', 'Rack Focus'],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        disabled={isRecording}
                        aria-pressed={motionPreset === id}
                        onClick={() => {
                          setMotionPreset(id);
                          setExportDurationMs(id === 'product-sweep' ? 6000 : 3000);
                        }}
                        className={`rounded border px-2 py-1 text-[10.5px] font-medium disabled:opacity-40 ${
                          motionPreset === id
                            ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <Slider label="Duration" value={exportDurationMs / 1000} min={2} max={10} step={0.5} fmt={(v) => `${v.toFixed(1)} s`} onChange={(v) => setExportDurationMs(Math.round(v * 1000))} />
                  <button
                    type="button"
                    disabled={!webmMime || isRecording}
                    onClick={() => void handleExportVideo(webmMime || undefined)}
                    className="w-full rounded bg-amber-400 py-2 font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                  >
                    {isRecording ? 'Recording Video...' : webmMime ? 'Export .WebM Video' : 'WebM Unavailable'}
                  </button>
                  {mp4Mime && (
                    <button
                      type="button"
                      disabled={isRecording}
                      onClick={() => void handleExportVideo(mp4Mime)}
                      className="w-full rounded border border-amber-400/60 bg-amber-500/15 py-2 font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                    >
                      {isRecording ? 'Recording MP4...' : 'Export Native .MP4'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={handleExportPng}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 py-2 font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <Camera className="h-3.5 w-3.5 text-sky-400" /> Export PNG ({canvasSize.width}×{canvasSize.height})
                  </button>
                  <div className="font-mono text-[10px] text-zinc-400">
                    {mp4Mime && webmMime
                      ? 'Browser supports native MP4 + WebM export.'
                      : mp4Mime
                      ? 'Browser supports native MP4 export (WebM unavailable).'
                      : webmMime
                      ? 'Native export is WebM (convert via ffmpeg for MP4). iOS/Safari falls back to PNG & STL.'
                      : 'Video MediaRecorder unavailable in this browser; PNG & STL exports remain active.'}
                  </div>
                </div>

                <div className="space-y-2.5 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-sky-300">
                    <Box className="h-3.5 w-3.5" /> 3D Print Watertight .STL
                  </div>
                  <Slider label="Width (mm)" value={stlWidthMm} min={50} max={220} step={5} fmt={(v) => `${v} mm`} onChange={setStlWidthMm} />
                  <Slider label="Relief Depth" value={stlReliefMm} min={1} max={14} step={0.5} fmt={(v) => `${v.toFixed(1)} mm`} onChange={setStlReliefMm} />
                  <label className="flex cursor-pointer items-center justify-between text-[11px] text-zinc-300">
                    <span>Invert for backlit lithophane</span>
                    <input type="checkbox" checked={stlInvert} onChange={(e) => setStlInvert(e.target.checked)} className="accent-sky-400" />
                  </label>
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={handleExportStl}
                    className="w-full rounded border border-sky-500/50 bg-sky-500/15 py-2 font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                  >
                    Download Watertight .STL
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-zinc-800 px-4 py-2 font-mono text-[10.5px] text-zinc-400">
            Zero photo uploads · Apache-2.0 · Model: Depth Anything V2 Small
          </div>
        </aside>
      </div>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  fmt,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  fmt: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const formatted = fmt(value);
  return (
    <div>
      <div className="mb-1 flex justify-between font-mono text-[11px]">
        <span className="text-zinc-400">{label}</span>
        <span className="font-semibold text-amber-300">{formatted}</span>
      </div>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={formatted}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
    </div>
  );
}
