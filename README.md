# LumaDepth

**Relight photos locally in one browser tab — drag virtual lights across estimated surface normals, protect product labels in Product-Safe Mode so fine print stays razor-sharp, click to refocus bokeh, slide headlines *behind* foreground subjects, export `.WebM` clips, or download a watertight binary `.STL` relief/lithophane. Zero install. Zero photo uploads. Zero watermarks.**

> **Live Studio (`v0.2.0`):** [https://jaimecab.github.io/LumaDepth/](https://jaimecab.github.io/LumaDepth/)  
> Deep-link examples: [`?scene=alpine`](https://jaimecab.github.io/LumaDepth/?scene=alpine) · [`?mode=product`](https://jaimecab.github.io/LumaDepth/?mode=product)

![LumaDepth 3D Relighting & Z-Depth Typography](./assets/hero-demo.png)

---

## Why LumaDepth?

Browser depth demos are usually single-trick toys — one repo for parallax, another for relighting, another for STL reliefs. **LumaDepth** brings them together with two distinct modes:

- **Product-Safe Mode (Label Guard, hardened in `v0.2.0`)** — anchors depth at the foreground label plane (`labelDepth`), keeps the protected label pixel-locked (`uv = centered`, zero warp, zero vignette darkening, zero rim backlight, neutral ink exposure), while applying real **AI depth-separated parallax & bokeh strictly to the background** plus a directional studio light sweep across estimated normals.
- **3D Studio Mode** — full disparity parallax warp, edge-aware golden-angle Poisson bokeh (click-to-refocus), atmospheric depth mist, and continuous Z-depth occluded typography.
- **Precomputed Showcase Scenes vs Real On-Device AI Inference** — the **3 built-in showcase scenes** (*Alpine Horizon*, *Ceramic Still Life*, *Sculpture Studio*) use precomputed depth maps so you can interact immediately without downloading a model. Dropping your own `PNG`/`JPG` photo (up to 25 MB) runs **`onnx-community/depth-anything-v2-small`** via `@huggingface/transformers` on **WebGPU (`fp16`)** with single-threaded **WASM (`q8`)** fallback on GitHub Pages (fetches ~25–50 MB of quantized weights from Hugging Face Hub once into browser cache; **zero user image bytes are uploaded**).
- **Strictly Closed C¹-Periodic Loops & Native Video Export** — all 5 motion presets (`product-sweep`, `orbit`, `dolly`, `breathing`, `light-sweep`) satisfy `f(0) = f(1)` and `f'(0) = f'(1)`, rendering exact `t=0` before `rec.start()` and closing `t=1.0` before `rec.stop()`. Supports `Original`, `1:1 Square`, or `9:16 Vertical` framing and offers native browser **`.MP4` export** when `MediaRecorder` reports `video/mp4` support alongside **`.WebM`** (convert WebM to H.264 MP4 externally via ffmpeg if needed).
- **Watertight Binary `.STL` Relief & Lithophane Export** — closed 2-manifold mesh with bilinear resampling, ASCII header sanitization, positive signed volume, and half-edge pairing verified in Node.js (`0` open edges, `0` duplicate edges).

## Verified `v0.2.0` Real-Photo Benchmark (vs Flat 2D Baseline 0 & Version A)

Measured across **8 real Wikimedia Commons photos** (6 active + 2 unseen holdout) with live `Depth Anything V2 Small` inference inside headless Edge Chromium (`eval_v020_results.json`):

| Photo (Split) | `Baseline 0` (2D) Med dB | `Version A` (3D) Med dB | **`Version B v0.2.0`** Med dB | Loop Seam PSNR (`t=0` vs last) | `bg/label` Motion Ratio | White-BG Blue Shift |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `01_fine_print_jar.jpg` (active) | 15.34 | 10.98 | **25.27** (`+9.93`) | **39.53 dB** (MAE 1.66) | **4.03×** | — |
| `02_cylindrical_can.jpg` (active) | 15.19 | 10.16 | **29.46** (`+14.27`) | **35.62 dB** (MAE 2.71) | **3.60×** | — |
| `03_glass_bottle.jpg` (active, white bg) | 23.40 | 18.55 | **30.38** (`+6.98`) | **39.73 dB** (MAE 1.92) | **7.45×** | `-52.02` (no blue) |
| `04_complex_table.jpg` (active) | 14.72 | 11.76 | **26.63** (`+11.91`) | **39.54 dB** (MAE 1.68) | **5.22×** | — |
| `05_vertical_portrait.jpg` (active, white bg) | 15.68 | 10.83 | **25.25** (`+9.57`) | **40.29 dB** (MAE 1.62) | **3.10×** | `-61.35` (no blue) |
| `06_hard_glossy.jpg` (active, white bg) | 19.88 | 14.30 | **28.51** (`+8.63`) | **36.73 dB** (MAE 2.56) | **5.09×** | `-35.48` (no blue) |
| **`holdout_01_product.jpg`** (UNSEEN, white bg) | 20.04 | 17.75 | **31.11** (`+11.07`) | **36.66 dB** (MAE 2.66) | **6.02×** | `-65.07` (no blue) |
| **`holdout_02_product.jpg`** (UNSEEN) | 19.53 | 15.95 | **31.33** (`+11.80`) | **38.34 dB** (MAE 1.97) | **5.01×** | — |

- **Median label fidelity:** `Version B v0.2.0` beats `Version A` **`8/8`** and strictly beats flat 2D `Baseline 0` **`8/8`** (up from `2/8` in `v0.1.0`).
- **3D depth separation proof (`bg/label ≥ 1.5×`):** **`8/8`** (`3.10×–7.45×` — background shifts/bokehs while protected label stays locked).
- **White-background blue rim halo:** **`4/4` eliminated** (neutral white rim gated off on bright backdrops; negative `B-R` delta reflects the default warm amber `#f59e0b` key light).
- **Loop continuity:** mathematically closed C¹ trajectories; post-VP9 decoded frame 0 vs last frame scores **`35.62–40.29 dB` PSNR** across `8/8` photos (`MAE 1.62–2.71/255`, `5/8 ≤ 2.5` vs H.264 `Baseline 0` `34.19–41.17 dB` due to lossy VP9 compression noise).
- **Privacy:** **`0` bytes** of user image uploaded over the network.
- **Disconnected offline test:** fresh empty Edge profile with CDP `Network.emulateNetworkConditions(offline=True)` fails gracefully in **`0.52s`** with a readable fallback message and responsive UI (browser blocked worker script load immediately while offline).

> **Honest scope & limitations:**
> - **Estimated normals:** Lighting reacts to *estimated* surface normals derived from monocular depth (`Depth Anything V2 Small`), not physically scanned 3D geometry.
> - **Difficult subjects:** Thin hair, transparent glass, mirror glare, and curved metallic reflections can still produce depth halos or uneven light sweeps.
> - **Warm backdrop tint:** Because the default key light is warm amber, bright white studio backdrops warm up slightly during the sweep unless you pick a neutral `#ffffff` key light.
> - **Compatibility (measured):** Verified on Windows 11 Edge Chromium (WebGL2 + WebM VP9 export; WebGPU & WASM fallback). Most iOS/Safari versions lack WebM `MediaRecorder` support — PNG and binary `.STL` exports remain available everywhere. Native MP4 export depends on browser `MediaRecorder` H.264 support.
> - **Performance:** Actual inference/export speed varies sharply by device and WebGPU vs WASM fallback; no universal FPS guarantee is claimed.
> - **GitHub Pages WASM bundling:** GitHub Pages serves `main:/docs` without COOP/COEP headers, so the worker runs single-threaded WASM (`numThreads = 1`) when `!crossOriginIsolated`. The Vite-emitted `ort-wasm-simd-threaded.jsep-*.wasm` (`21.6 MB`) stays in `docs/assets/` so Pages deployments work without external CDN mismatches (Actions template in [`docs-ci.yml.example`](./docs-ci.yml.example)).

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
