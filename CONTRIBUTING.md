# Contributing to LumaDepth

Thanks for helping make browser-local 3D depth photography open, fast, and watermark-free.

## Local Setup

```bash
git clone https://github.com/jaimecab/LumaDepth.git
cd LumaDepth
node tests/stl_kernel.mjs

cd web
npm install
npm run dev
```

## Engineering Rules

1. **Zero uploads by default.** Photos, depth maps, video frames, and STL meshes stay 100% in browser RAM/GPU.
2. **Watertight STL guarantees.** Any change to `shared/stlKernel.mjs` must keep `node tests/stl_kernel.mjs` passing with `open_edges=0` and `duplicate_edges=0`.
3. **Graceful GPU/WASM fallbacks.** Always fall back cleanly when WebGPU or `MediaRecorder` WebM is unavailable (e.g., Safari).
