export interface StlOptions {
  widthMm?: number;
  baseMm?: number;
  reliefMm?: number;
  invert?: boolean;
  headerLabel?: string;
}

export interface StlResult {
  buffer: ArrayBuffer;
  triCount: number;
  byteLength: number;
  dimensionsMm: { width: number; height: number; maxDepth: number };
}

export function generateWatertightReliefStl(
  depthGrid: Float32Array | number[],
  width: number,
  height: number,
  options?: StlOptions
): StlResult;

export function downsampleDepthToGrid(
  rgba: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  targetMaxDim?: number
): { grid: Float32Array; width: number; height: number };
