# Third-Party Licenses & Notices

`LumaDepth` is licensed under the **Apache License, Version 2.0** (see [LICENSE](./LICENSE)).

The built browser bundle in `docs/assets/` incorporates or depends on the following open-source software:

| Package | License | Role |
| :--- | :--- | :--- |
| `@huggingface/transformers` | Apache-2.0 | Browser ML inference pipeline & image utilities |
| `onnxruntime-web` (incl. `ort-wasm-simd-threaded.jsep-*.wasm`) | MIT | WebGPU & WebAssembly ONNX execution runtime |
| `react` / `react-dom` | MIT | UI runtime |
| `lucide-react` | ISC | UI icons |
| `tailwindcss` | MIT | Utility CSS framework (compiled at build time) |

## Runtime-Fetched Model Weights (Not Bundled)

When a user drops a custom photo for on-device AI depth estimation, the browser downloads quantized weights directly from Hugging Face Hub:

- **`onnx-community/depth-anything-v2-small`** (derived from **Depth Anything V2 Small**, Apache-2.0).

No model weights are committed to this repository, and no user photos are uploaded to any server.
