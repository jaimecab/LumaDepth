# LumaDepth

**Turn any flat photo into an interactive 3D studio scene — drag virtual lights across surface normals, click anywhere to refocus bokeh, slide headlines *behind* foreground subjects in continuous Z-depth, export VP9 `.WebM` 3D parallax video, or download a watertight binary `.STL` relief/lithophane. Zero install. Zero photo uploads. Zero watermarks.**

> **Live Studio:** [https://jaimecab.github.io/LumaDepth/](https://jaimecab.github.io/LumaDepth/)

![LumaDepth 3D Relighting & Z-Depth Typography](./assets/hero-demo.png)

---

## Why LumaDepth?

Open-source browser depth experiments are usually single-trick demos — one repo for parallax, another for relighting, another for STL reliefs, another requiring Python/PyTorch. **LumaDepth** unifies the creative loop into one **WebGL2 + WebGPU** darkroom:

- **Instant Start (No Model Download Needed for Showcase Scenes)** — includes **3 built-in studio scenes** (*Alpine Horizon*, *Ceramic Still Life*, *Sculpture Studio*) with exact ground-truth depth maps so you can interact immediately once the page loads.
- **On-Device AI Depth** — drop any `PNG`/`JPG` photo (up to 25 MB) to run **`onnx-community/depth-anything-v2-small`** via `@huggingface/transformers` on **WebGPU (`fp16`)** with automatic **WASM (`q8`)** fallback (or load your own grayscale depth map). User photos stay in browser memory and are never uploaded.
- **Draggable 3D Key Light + Rim Relighting** — multi-radius smoothed Sobel depth-normal shading in WebGL2 with adjustable ambient, specular gloss, normal relief, light color & depth mist. Keyboard arrows move the light orb and focal plane too.
- **Edge-Aware Click-to-Refocus Bokeh** — click anywhere on the photo (zoom/parallax compensated) to sample depth `(x, y)` and rack-focus a golden-angle Poisson disc blur with exponential depth-edge weighting.
- **Continuous Z-Depth Typography** — render auto-fitted headlines *inside* the shader so foreground subjects occlude text naturally as you drag `Z-Depth Layer`.
- **Real VP9/VP8 `.WebM` Parallax Video** — 4 camera motion presets (`Orbit`, `Dolly Zoom`, `Rack Focus`, `Light Sweep`) recorded client-side via `MediaRecorder` with `try/finally` track cleanup and stop timeout.
- **Watertight Binary `.STL` Relief & Lithophane Export** — closed 2-manifold mesh with bilinearly resampled heights, sanitized ASCII headers, finite-number guards, positive signed volume, and half-edge pairing verified in Node.js (`0` open edges, `0` duplicate edges).

### Demo Animation

![LumaDepth Walkthrough](./assets/demo.gif)

---

## Depth & 3D Normals Inspector

![LumaDepth 3D Normals View](./assets/depth-normals.png)

---

## Comparison vs Existing OSS Projects (checked 2026-12-27)

| Tool | Parallax Video | Live 3D Relight | Click-to-Refocus Bokeh | Z-Depth Text | Watertight `.STL` | Zero-Install Browser |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`LumaDepth`** | **Yes (VP9 WebM)** | **Yes (draggable orb)** | **Yes (Poisson)** | **Yes (continuous Z)** | **Yes (manifold verified)** | **Yes** |
| `dougalder/DeepParallax` | Yes | No | Yes | No | No | Yes |
| `biaobiao2233/virtual-light` | No | Yes | No | No | No | Yes |
| `FlatSolid/photo-relief` | No | No | No | No | Yes | Yes |
| `willthehuman/depth-of-field-studio` | No | No | Yes (metric) | No | No | No (Python + Depth Pro) |

> **Honest scope & runtime notes:**
> - **Monocular depth limits:** `Depth Anything V2 Small` works best on clear foreground/background separation. Very thin hair, transparent glass, and mirror reflections can show halo artifacts around depth edges.
> - **Network requests:** Built-in showcase scenes need no model download. Running AI depth on your own photo fetches quantized model weights from Hugging Face Hub (~25–50 MB depending on backend) into browser cache; your photo itself is never uploaded.
> - **Browser video export:** Most iOS/Safari versions lack WebM `MediaRecorder` support; PNG and binary `.STL` export remain available everywhere.
> - **GitHub Pages WASM bundling:** GitHub Pages serves `main:/docs` without COOP/COEP headers, so the worker runs single-threaded WASM (`numThreads = 1`) when `!crossOriginIsolated`. The Vite-emitted `ort-wasm-simd-threaded.jsep-*.wasm` (`21.6 MB`) is kept in `docs/assets/` so Pages deployments work without external CDN mismatches. An Actions workflow template is included in [`docs-ci.yml.example`](./docs-ci.yml.example).
> - **3D printing:** Geometry is mathematically closed 2-manifold (`open_edges=0`, `duplicate_edges=0`, positive signed volume); inspect overhangs/thickness in your slicer (PrusaSlicer / Bambu Studio / OrcaSlicer) before printing.

---

## Verified Automated Checks

Run locally with:

```bash
node tests/stl_kernel.mjs
npm --prefix web run build
```

- **Watertight STL Kernel (`node tests/stl_kernel.mjs`):** relief dome (`1,724` tris, positive signed volume), inverted lithophane (`1,724` tris), bilinearly resampled ramp (`1,196` tris), `solid`/non-ASCII header sanitization, `open_edges=0`, `duplicate_edges=0`, unit outward normals matching geometric winding (`dot > 0.999`), and `5/5` invalid-input guards.
- **Headless Edge Chromium Verification:** `WebGL2` rendering confirmed, `video/webm;codecs=vp9` EBML magic header `1a45dfa3` verified, and desktop (`1440×900`) + mobile (`390×844`) layouts visually inspected.
- **Third-Party Notices:** See [`THIRD_PARTY_LICENSES.md`](./THIRD_PARTY_LICENSES.md).

---

## License

Apache-2.0 — see [`LICENSE`](./LICENSE).
