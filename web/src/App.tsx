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
  type RenderParams,
  type ViewMode,
} from './engine/webglStage';
import {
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
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return [1, 1, 1];
  }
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

/** Mirror the shader's zoom + 2-step iterative parallax UV mapping for accurate click-to-refocus. */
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
  const [activeSceneId, setActiveSceneId] = useState<string>(scenes[0].id);
  const [colorCanvas, setColorCanvas] = useState<HTMLCanvasElement>(scenes[0].colorCanvas);
  const [depthCanvas, setDepthCanvas] = useState<HTMLCanvasElement>(scenes[0].depthCanvas);
  const [depthRgba, setDepthRgba] = useState<Uint8ClampedArray>(scenes[0].depthRgba);
  const [imgSize, setImgSize] = useState<{ width: number; height: number }>({
    width: scenes[0].width,
    height: scenes[0].height,
  });
  const [renderVersion, setRenderVersion] = useState<number>(0);
  const [dragOver, setDragOver] = useState<boolean>(false);
  const [glWarning, setGlWarning] = useState<string | null>(null);

  // UI & studio parameters
  const [tab, setTab] = useState<ControlTab>('light');
  const [viewMode, setViewMode] = useState<ViewMode>('studio');
  const [splitX, setSplitX] = useState<number>(0.5);
  const [camX, setCamX] = useState<number>(0.18);
  const [camY, setCamY] = useState<number>(-0.08);
  const [camZoom, setCamZoom] = useState<number>(1.04);
  const [parallaxStrength, setParallaxStrength] = useState<number>(0.032);
  const [focusZ, setFocusZ] = useState<number>(scenes[0].defaultFocusZ);
  const [aperture, setAperture] = useState<number>(0.55);

  const [lightX, setLightX] = useState<number>(scenes[0].defaultLight.x);
  const [lightY, setLightY] = useState<number>(scenes[0].defaultLight.y);
  const [lightZ, setLightZ] = useState<number>(0.68);
  const [lightColorHex, setLightColorHex] = useState<string>(scenes[0].defaultLight.color);
  const [lightIntensity, setLightIntensity] = useState<number>(0.85);
  const [ambient, setAmbient] = useState<number>(0.62);
  const [specular, setSpecular] = useState<number>(0.45);
  const [rimIntensity, setRimIntensity] = useState<number>(0.7);
  const [normalStrength, setNormalStrength] = useState<number>(2.8);

  const [mistDensity, setMistDensity] = useState<number>(0.22);
  const [mistColorHex, setMistColorHex] = useState<string>('#1e293b');

  const [textEnabled, setTextEnabled] = useState<boolean>(true);
  const [textValue, setTextValue] = useState<string>(scenes[0].defaultText);
  const [textZ, setTextZ] = useState<number>(scenes[0].defaultTextZ);
  const [textSize, setTextSize] = useState<number>(28);
  const [textY, setTextY] = useState<number>(42);
  const [textColor, setTextColor] = useState<string>('#fff7ed');
  const [textOpacity, setTextOpacity] = useState<number>(0.94);

  // Exports
  const [motionPreset, setMotionPreset] = useState<MotionPreset>('orbit');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [stlWidthMm, setStlWidthMm] = useState<number>(120);
  const [stlReliefMm, setStlReliefMm] = useState<number>(6.0);
  const [stlInvert, setStlInvert] = useState<boolean>(false);

  // Interactive reticle & dragging
  const [draggingLight, setDraggingLight] = useState<boolean>(false);
  const [reticle, setReticle] = useState<{ show: boolean; x: number; y: number }>({
    show: false,
    x: 0.5,
    y: 0.5,
  });

  // AI worker status
  const [aiStatus, setAiStatus] = useState<string>(
    'Built-in depth map loaded · Drop a photo for AI depth (fetches model from Hugging Face)'
  );
  const [aiProgress, setAiProgress] = useState<number | null>(null);
  const [aiBusy, setAiBusy] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string>(
    'Click photo to refocus · Drag glowing amber orb to move 3D light'
  );

  const webmMime = useMemo(() => detectWebmMime(), []);

  // Build WebGL2 stage once + listen for context loss/restoration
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

  // Sync color, depth & typography textures and trigger immediate re-render (fixes stale-frame bug)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = imgSize.width;
      canvas.height = imgSize.height;
    }
    stageRef.current?.setColorSource(colorCanvas);
    setRenderVersion((v) => v + 1);
  }, [colorCanvas, imgSize]);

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
    }),
    [
      camX, camY, camZoom, parallaxStrength, focusZ, aperture,
      lightX, lightY, lightZ, lightColorHex, lightIntensity, ambient,
      specular, rimIntensity, normalStrength, mistDensity, mistColorHex,
      textEnabled, textZ, textOpacity, viewMode, splitX, reticle,
    ]
  );

  currentParamsRef.current = currentParams;

  // Draw frame whenever parameters OR texture sources update
  useEffect(() => {
    if (!isPlaying && !isRecording) {
      stageRef.current?.render(currentParams);
    }
  }, [currentParams, renderVersion, isPlaying, isRecording]);

  // Smooth preview loop (reads currentParamsRef so slider tweaks do not reset t0)
  useEffect(() => {
    if (!isPlaying) {
      if (animRef.current) cancelAnimationFrame(animRef.current);
      animRef.current = null;
      return;
    }
    const t0 = performance.now();
    const tick = () => {
      const base = currentParamsRef.current;
      if (base) {
        const t = ((performance.now() - t0) % 3200) / 3200;
        const ang = t * Math.PI * 2;
        const p: RenderParams = { ...base, showReticle: false };
        if (motionPreset === 'orbit') {
          p.camX = Math.sin(ang) * 0.65;
          p.camY = Math.cos(ang) * 0.35;
          p.camZoom = 1.07;
        } else if (motionPreset === 'dolly') {
          p.camX = Math.sin(ang * 0.5) * 0.2;
          p.camZoom = 1.02 + Math.sin(t * Math.PI) * 0.14;
        } else if (motionPreset === 'breathing') {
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
        stageRef.current?.render(p);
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
      exportWebm: async (ms = 1400) => {
        if (!canvasRef.current || !stageRef.current) throw new Error('Stage not ready');
        const safeMs = Math.max(100, Math.min(15_000, Number(ms) || 1400));
        const res = await exportParallaxWebm(
          canvasRef.current,
          stageRef.current,
          currentParams,
          motionPreset,
          safeMs
        );
        return { size: res.size, hdr: res.hdr, mime: res.mime };
      },
      buildStlInfo: () => {
        const ds = downsampleDepthToGrid(depthRgba, imgSize.width, imgSize.height, 140);
        const stl = generateWatertightReliefStl(ds.grid, ds.width, ds.height, {
          widthMm: stlWidthMm,
          baseMm: stlInvert ? 0.8 : 1.6,
          reliefMm: stlReliefMm,
          invert: stlInvert,
        });
        return { byteLength: stl.byteLength, triCount: stl.triCount, dimensionsMm: stl.dimensionsMm };
      },
      isWebGL2: () => Boolean(stageRef.current?.isWebGL2),
    };
    return () => {
      delete (window as any).__lumadepth;
    };
  }, [currentParams, depthRgba, imgSize, motionPreset, stlInvert, stlReliefMm, stlWidthMm]);

  const loadScene = useCallback((scene: ShowcaseScene) => {
    // Invalidate any in-flight AI worker result so stale depth never overwrites this scene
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
    setAiStatus(`Ground-truth depth loaded for "${scene.label}" (no model download needed)`);
    setStatusMsg('Click photo to refocus · Drag glowing amber orb to move 3D light');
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
        if (msg.id !== activeJobIdRef.current) return; // Ignore stale result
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
        setStatusMsg('AI depth applied — click to refocus, drag light orb, or export STL / WebM');
      } else if (msg.type === 'error') {
        if (typeof msg.id === 'number' && msg.id !== activeJobIdRef.current) return;
        setAiBusy(false);
        setAiProgress(null);
        setAiStatus(`AI fallback: ${msg.message} (you can also load a grayscale depth map PNG)`);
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

      // Immediate luminance preview depth while AI worker runs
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
      // Invalidate any pending AI worker job so it won't overwrite custom depth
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
      parallaxStrength,
      focusZ
    );
    setFocusZ(Number(sampledZ.toFixed(2)));
    setReticle({ show: true, x: nx, y: ny });
    if (reticleTimerRef.current) window.clearTimeout(reticleTimerRef.current);
    reticleTimerRef.current = window.setTimeout(() => {
      setReticle((r) => ({ ...r, show: false }));
    }, 1100);
    setStatusMsg(`Refocused focal plane to depth Z = ${sampledZ.toFixed(2)} (click anywhere to shift bokeh)`);
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (draggingLight) return;
    const box = stageBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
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
    stageRef.current?.render({ ...currentParams, showReticle: false });
    c.toBlob((blob) => {
      if (!blob) {
        setStatusMsg('PNG export failed (browser returned an empty image).');
        return;
      }
      downloadBlob(blob, `lumadepth-${activeSceneId}.png`);
      setStatusMsg(`Exported crisp ${imgSize.width}×${imgSize.height} PNG`);
    }, 'image/png');
  };

  const handleExportWebm = async () => {
    if (!canvasRef.current || !stageRef.current || !webmMime || isRecording) return;
    setIsPlaying(false);
    setIsRecording(true);
    setStatusMsg(`Recording 2.4s 3D ${motionPreset} parallax clip (${webmMime})...`);
    try {
      const res = await exportParallaxWebm(
        canvasRef.current,
        stageRef.current,
        currentParams,
        motionPreset,
        2400
      );
      downloadBlob(res.blob, `lumadepth-${activeSceneId}-${motionPreset}.webm`);
      setStatusMsg(`Exported real WebM: ${Math.round(res.size / 1024)} KB (EBML ${res.hdr})`);
    } catch (err) {
      setStatusMsg(`WebM export failed: ${err instanceof Error ? err.message : String(err)}`);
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
        `Exported watertight binary STL: ${stl.triCount.toLocaleString()} tris · ${Math.round(stl.byteLength / 1024)} KB (${stl.dimensionsMm.width}×${stl.dimensionsMm.height}×${stl.dimensionsMm.maxDepth} mm)`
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
      {/* Cinema Darkroom Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#101014] px-3 py-2 sm:gap-3 sm:px-5 sm:py-2.5">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-amber-400 to-orange-600 text-zinc-950 shadow-lg shadow-amber-500/20">
            <Sun className="h-4 w-4 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-white">LumaDepth</h1>
              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                v0.1.0 · WebGPU
              </span>
            </div>
            <p className="hidden text-[11px] text-zinc-400 sm:block">
              AI 3D Depth Studio · Relighting · Bokeh · Z-Depth Type · WebM · Watertight STL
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
            <ImagePlus className="h-3.5 w-3.5" /> Open Photo
          </button>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            aria-label="Open photo for AI 3D depth estimation"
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
      <div className="grid flex-1 grid-cols-1 lg:grid-cols-[1fr_336px]">
        {/* Interactive WebGL2 Darkroom Stage */}
        <main className="flex flex-col items-center justify-center gap-2.5 p-3 sm:gap-3 sm:p-5">
          {/* View Mode Bar */}
          <div className="flex w-full max-w-[920px] flex-wrap items-center justify-between gap-2">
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
                  className={`flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
                    viewMode === m ? 'bg-amber-500/20 text-amber-200' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-3 w-3" /> {label}
                </button>
              ))}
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
                    className="w-24"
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
                {isPlaying ? 'Stop' : 'Play 3D'}
              </button>
            </div>
          </div>

          {/* Canvas Stage + Draggable Light Orb */}
          <div
            ref={stageBoxRef}
            tabIndex={0}
            aria-label="Interactive 3D depth viewport. Click or press arrow keys to move the focal plane."
            onClick={handleStageClick}
            onKeyDown={handleStageKeyDown}
            onPointerMove={handlePointerMove}
            className="relative w-full max-w-[920px] touch-none cursor-crosshair select-none overflow-hidden rounded-xl border border-zinc-800 bg-black shadow-2xl shadow-black/80 focus:outline-none focus:ring-2 focus:ring-amber-400/60"
          >
            <canvas
              ref={canvasRef}
              width={imgSize.width}
              height={imgSize.height}
              className="block h-auto w-full"
            />

            {/* Draggable 3D Key Light Orb Handle (44x44 touch target around glowing core) */}
            {viewMode !== 'depth' && viewMode !== 'normals' && (
              <button
                type="button"
                aria-label="Virtual 3D studio light position. Drag or press arrow keys to move."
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
                title="Drag or use arrow keys to move 3D key light"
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

          {/* HUD Status Strip */}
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
              ['optics', 'Optics', Focus],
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
            {/* Tab 1: 3D Relighting */}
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
                <Slider label="Normal Relief" value={normalStrength} min={1} max={12} step={0.5} fmt={(v) => v.toFixed(1)} onChange={setNormalStrength} />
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

            {/* Tab 2: Optics & Parallax */}
            {tab === 'optics' && (
              <div className="space-y-3.5">
                <p className="rounded border border-zinc-800 bg-zinc-950 p-2.5 text-[11px] text-zinc-400">
                  Click anywhere on the photo (even while zoomed or panned) to move the focal plane immediately.
                </p>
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

            {/* Tab 3: Continuous Z-Depth Typography */}
            {tab === 'type' && (
              <div className="space-y-3.5">
                <label className="flex cursor-pointer items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2">
                  <span className="font-medium text-zinc-200">Enable Z-Depth Text</span>
                  <input type="checkbox" checked={textEnabled} onChange={(e) => setTextEnabled(e.target.checked)} className="accent-amber-400" />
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
                <p className="text-[11px] text-zinc-400">
                  Drag <b>Z-Depth Layer</b> to slide your headline physically behind foreground subjects while staying in front of the background.
                </p>
              </div>
            )}

            {/* Tab 4: Exports (PNG, WebM, Watertight STL) */}
            {tab === 'export' && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase text-amber-300">
                    <Film className="h-3.5 w-3.5" /> 3D Parallax Video (.WebM)
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      ['orbit', 'Orbit'],
                      ['dolly', 'Dolly Zoom'],
                      ['breathing', 'Rack Focus'],
                      ['light-sweep', 'Light Sweep'],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        disabled={isRecording}
                        aria-pressed={motionPreset === id}
                        onClick={() => setMotionPreset(id)}
                        className={`rounded border px-2 py-1 text-[11px] font-medium disabled:opacity-40 ${
                          motionPreset === id
                            ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!webmMime || isRecording}
                    onClick={() => void handleExportWebm()}
                    className="w-full rounded bg-amber-400 py-2 font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-40"
                  >
                    {isRecording ? 'Recording WebM...' : webmMime ? 'Export Real .WebM' : 'WebM Unavailable'}
                  </button>
                  <button
                    type="button"
                    disabled={isRecording}
                    onClick={handleExportPng}
                    className="flex w-full items-center justify-center gap-1.5 rounded border border-zinc-700 bg-zinc-900 py-2 font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <Camera className="h-3.5 w-3.5 text-sky-400" /> Export Studio PNG
                  </button>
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
                  <div className="font-mono text-[10.5px] text-zinc-400">
                    Closed 2-manifold binary STL verified by half-edge pairing & positive signed volume in Node.js tests.
                  </div>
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
