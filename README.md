# LumaDepth

**Relight photos locally in one browser tab — drag virtual lights across estimated surface normals, protect product labels in Product-Safe Mode so fine print stays razor-sharp, click to refocus bokeh, slide headlines *behind* foreground subjects, export `.WebM` clips, or download a watertight binary `.STL` relief/lithophane. Zero install. Zero photo uploads. Zero watermarks.**

> **Live Studio:** [https://jaimecab.github.io/LumaDepth/](https://jaimecab.github.io/LumaDepth/)  
> Deep-link examples: [`?scene=alpine`](https://jaimecab.github.io/LumaDepth/?scene=alpine) · [`?mode=product`](https://jaimecab.github.io/LumaDepth/?mode=product)

![LumaDepth 3D Relighting & Z-Depth Typography](./assets/hero-demo.png)

---

## Why LumaDepth?

Browser depth demos are usually single-trick toys — one repo for parallax, another for relighting, another for STL reliefs. **LumaDepth** brings them together with two distinct modes:

- **Product-Safe Mode (Label Guard)** — protect a label or logo region (`parallax = 0`, locked sharp focus, softer specular) while sweeping directional studio lighting and subtle micro-zoom (`<= 2.4%`). Avoids warping small typography and limits disocclusion so hidden backgrounds are never hallucinated.
- **3D Studio Mode** — full disparity parallax warp, edge-aware golden-angle Poisson bokeh (click-to-refocus), atmospheric depth mist, and continuous Z-depth occluded typography.
- **Precomputed Showcase Scenes vs Real On-Device AI Inference** — the **3 built-in showcase scenes** (*Alpine Horizon*, *Ceramic Still Life*, *Sculpture Studio*) use precomputed depth maps so you can interact immediately without downloading a model. Dropping your own `PNG`/`JPG` photo (up to 25 MB) runs **`onnx-community/depth-anything-v2-small`** via `@huggingface/transformers` on **WebGPU (`fp16`)** with single-threaded **WASM (`q8`)** fallback on GitHub Pages (fetches ~25–50 MB of quantized weights from Hugging Face Hub once into browser cache; **zero user image bytes are uploaded**).
- **Native `.WebM` Export & Aspect Framing** — export `Original`, `1:1 Square`, or `9:16 Vertical` clips (`Light Sweep (6s)`, `3D Orbit`, `Dolly Zoom`, `Rack Focus`) via `MediaRecorder` with `try/finally` track cleanup. *(No native in-app MP4 encoder; convert WebM to H.264 MP4 externally with ffmpeg if needed.)*
- **Watertight Binary `.STL` Relief & Lithophane Export** — closed 2-manifold mesh with bilinear resampling, ASCII header sanitization, positive signed volume, and half-edge pairing verified in Node.js (`0` open edges, `0` duplicate edges).

> **Honest scope & limitations:**
> - **Estimated normals:** Lighting reacts to *estimated* surface normals derived from monocular depth (`Depth Anything V2 Small`), not physically scanned 3D geometry.
> - **Difficult subjects:** Thin hair, transparent glass, mirror glare, and curved metallic reflections can still produce depth halos or uneven light sweeps.
> - **Compatibility (measured):** Verified on Windows 11 Edge Chromium (WebGL2 + WebM VP9 export; WebGPU & WASM fallback). Most iOS/Safari versions lack WebM `MediaRecorder` support — PNG and binary `.STL` exports remain available everywhere.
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
