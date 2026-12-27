/**
 * LumaDepth WebGL2 Multi-Effect Shader Pipeline
 * Supports two distinct creative modes:
 *   - Version A ("3D Studio"): full disparity parallax warp + edge-aware Poisson bokeh
 *     + multi-radius Sobel estimated-normal relighting + mist + continuous Z-depth typography.
 *   - Version B ("Product-Safe / Label Guard"): protects a user-defined label/logo mask
 *     (zero warp, locked razor-sharp focus inside mask) while sweeping directional
 *     estimated-normal studio lighting & safe micro-zoom across the scene — preventing
 *     label warping and hallucinated disocclusion artifacts.
 *
 * Also supports clean contain-fit backdrop framing for Original, 9:16 Vertical, and 1:1 Square
 * exports, WebGL2 context-loss/restore recovery, clean GPU disposal, and GLSL ES 3.00 UB-safe pow().
 */

export type ViewMode = 'studio' | 'depth' | 'normals' | 'split';
export type AspectMode = 'original' | 'vertical' | 'square';

export interface RenderParams {
  camX: number; // -1..1
  camY: number; // -1..1
  camZoom: number; // 1..1.2
  parallaxStrength: number; // 0..0.06
  focusZ: number; // 0..1
  aperture: number; // 0..1
  lightX: number; // 0..1
  lightY: number; // 0..1
  lightZ: number; // 0.1..1.2
  lightColor: [number, number, number];
  lightIntensity: number; // 0..2.2
  ambient: number; // 0.2..1.2
  specular: number; // 0..1.5
  rimIntensity: number; // 0..1.5
  normalStrength: number; // 1..12
  mistDensity: number; // 0..1
  mistColor: [number, number, number];
  textEnabled: boolean;
  textZ: number; // 0..1
  textOpacity: number; // 0..1
  viewMode: ViewMode;
  splitX: number; // 0..1
  showReticle: boolean;
  reticleX: number;
  reticleY: number;
  // Version B — Product-Safe / Label Guard Mode
  productSafe: boolean;
  protectRect: [number, number, number, number]; // [x0, y0, x1, y1] in image UV 0..1
  protectFeather: number; // 0.01..0.15
  showProtectOverlay: boolean;
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform sampler2D uText;
uniform vec2 uResolution;
uniform vec2 uImageSize;

uniform vec2 uCam;
uniform float uCamZoom;
uniform float uParallax;
uniform float uFocusZ;
uniform float uAperture;

uniform vec3 uLightPos;
uniform vec3 uLightColor;
uniform float uLightIntensity;
uniform float uAmbient;
uniform float uSpecular;
uniform float uRimIntensity;
uniform float uNormalStrength;

uniform float uMistDensity;
uniform vec3 uMistColor;

uniform float uTextEnabled;
uniform float uTextZ;
uniform float uTextOpacity;

uniform int uViewMode; // 0=studio, 1=depth, 2=normals, 3=split
uniform float uSplitX;
uniform float uShowReticle;
uniform vec2 uReticlePos;

uniform float uProductSafe;
uniform vec4 uProtectRect; // x0, y0, x1, y1
uniform float uProtectFeather;
uniform float uShowProtectOverlay;

float sampleDepth(vec2 uv) {
  return texture(uDepth, clamp(uv, 0.002, 0.998)).r;
}

// Smooth feathered mask inside uProtectRect (1.0 = fully protected label region, 0.0 = outside)
float computeProtectMask(vec2 uv) {
  if (uProductSafe < 0.5) return 0.0;
  float f = max(0.005, uProtectFeather);
  float left   = smoothstep(uProtectRect.x - f, uProtectRect.x + f, uv.x);
  float right  = 1.0 - smoothstep(uProtectRect.z - f, uProtectRect.z + f, uv.x);
  float top    = smoothstep(uProtectRect.y - f, uProtectRect.y + f, uv.y);
  float bottom = 1.0 - smoothstep(uProtectRect.w - f, uProtectRect.w + f, uv.y);
  return clamp(left * right * top * bottom, 0.0, 1.0);
}

vec3 computeNormal(vec2 uv, vec2 px) {
  // Multi-radius smoothed Sobel reduces 8-bit quantization contour rings
  vec2 p1 = px * 2.5;
  vec2 p2 = px * 5.5;
  float tl = mix(sampleDepth(uv + vec2(-p1.x, -p1.y)), sampleDepth(uv + vec2(-p2.x, -p2.y)), 0.5);
  float t  = mix(sampleDepth(uv + vec2( 0.0,  -p1.y)), sampleDepth(uv + vec2( 0.0,  -p2.y)), 0.5);
  float tr = mix(sampleDepth(uv + vec2( p1.x, -p1.y)), sampleDepth(uv + vec2( p2.x, -p2.y)), 0.5);
  float l  = mix(sampleDepth(uv + vec2(-p1.x,  0.0 )), sampleDepth(uv + vec2(-p2.x,  0.0 )), 0.5);
  float r  = mix(sampleDepth(uv + vec2( p1.x,  0.0 )), sampleDepth(uv + vec2( p2.x,  0.0 )), 0.5);
  float bl = mix(sampleDepth(uv + vec2(-p1.x,  p1.y)), sampleDepth(uv + vec2(-p2.x,  p2.y)), 0.5);
  float b  = mix(sampleDepth(uv + vec2( 0.0,   p1.y)), sampleDepth(uv + vec2( 0.0,   p2.y)), 0.5);
  float br = mix(sampleDepth(uv + vec2( p1.x,  p1.y)), sampleDepth(uv + vec2( p2.x,  p2.y)), 0.5);
  float dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  float dy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
  return normalize(vec3(-dx * uNormalStrength, -dy * uNormalStrength, 1.0));
}

vec3 depthColorRamp(float t) {
  vec3 c0 = vec3(0.05, 0.07, 0.16);
  vec3 c1 = vec3(0.09, 0.42, 0.72);
  vec3 c2 = vec3(0.20, 0.80, 0.65);
  vec3 c3 = vec3(0.96, 0.68, 0.14);
  vec3 c4 = vec3(0.99, 0.96, 0.88);
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.50) return mix(c1, c2, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c2, c3, (t - 0.50) / 0.25);
  return mix(c3, c4, (t - 0.75) / 0.25);
}

void main() {
  float canvasAspect = uResolution.x / max(1.0, uResolution.y);
  float imgAspect = uImageSize.x / max(1.0, uImageSize.y);
  // Map screen vUv into contain-fitted image UV without stretching in 9:16 / 1:1 modes
  vec2 fitScale = canvasAspect > imgAspect
    ? vec2(canvasAspect / imgAspect, 1.0)
    : vec2(1.0, imgAspect / canvasAspect);
  vec2 imgUv = (vUv - 0.5) * fitScale + 0.5;

  // Clean studio darkroom matte outside contain bounds (for 9:16 / 1:1 export frames)
  if (imgUv.x < 0.0 || imgUv.x > 1.0 || imgUv.y < 0.0 || imgUv.y > 1.0) {
    float bgDist = length((vUv - 0.5) * vec2(1.2, 1.1));
    vec3 backdrop = mix(vec3(0.09, 0.09, 0.11), vec3(0.03, 0.03, 0.04), smoothstep(0.15, 0.95, bgDist));
    // Subtle studio rim wash matching the sweeping key light color
    float keyGlow = exp(-length(vUv - uLightPos.xy) * 2.2) * 0.14 * uLightIntensity;
    backdrop += uLightColor * keyGlow;
    fragColor = vec4(clamp(backdrop, 0.0, 1.0), 1.0);
    return;
  }

  vec2 px = 1.0 / max(uImageSize, vec2(1.0));
  float minDim = max(1.0, min(uImageSize.x, uImageSize.y));
  vec2 centered = (imgUv - 0.5) / max(1.0, uCamZoom) + 0.5;

  // Compute Label Guard mask in unwarped image coordinates
  float pMask = computeProtectMask(centered);
  // Foreground depth anchor at the center of the protected label box
  vec2 labelCenter = clamp((uProtectRect.xy + uProtectRect.zw) * 0.5, 0.002, 0.998);
  float labelDepth = sampleDepth(labelCenter);

  // Iterative 2-step disparity parallax warp:
  // - 3D Studio mode: full disparity warp around uFocusZ.
  // - Product-Safe mode: true AI depth-separated parallax anchored at labelDepth!
  //   The protected label (pMask = 1) and foreground subject plane (d >= labelDepth - 0.06)
  //   stay pixel-locked (0 warp, razor-sharp ink), while the deeper background (d < labelDepth)
  //   shifts with parallax & bokeh — physically impossible in flat 2D!
  float d0 = sampleDepth(centered);
  float bgFactor0 = smoothstep(0.06, 0.28, max(0.0, labelDepth - d0));
  float safeParallax0 = uProductSafe > 0.5
    ? uParallax * 0.85 * bgFactor0 * (1.0 - pMask)
    : uParallax;
  float anchorZ = uProductSafe > 0.5 ? labelDepth : uFocusZ;

  vec2 uv = centered - uCam * (d0 - anchorZ) * safeParallax0;
  float d1 = sampleDepth(uv);
  float bgFactor1 = smoothstep(0.06, 0.28, max(0.0, labelDepth - d1));
  float safeParallax1 = uProductSafe > 0.5
    ? uParallax * 0.85 * bgFactor1 * (1.0 - pMask)
    : uParallax;
  uv = centered - uCam * (d1 - anchorZ) * safeParallax1;
  uv = clamp(uv, 0.002, 0.998);

  // Strictly lock inside label mask to unwarped 1:1 coordinate (zero resampling drift)
  if (pMask > 0.999) {
    uv = centered;
  }

  float depth = sampleDepth(uv);
  vec3 normal = computeNormal(uv, px);

  if (uViewMode == 1) {
    fragColor = vec4(depthColorRamp(depth), 1.0);
    return;
  }
  if (uViewMode == 2) {
    fragColor = vec4(normal * 0.5 + 0.5, 1.0);
    return;
  }

  float vig = 1.0 - smoothstep(0.42, 1.18, length((imgUv - 0.5) * vec2(1.22, 1.12)));
  vec3 baseCol = texture(uColor, uv).rgb;
  if (uViewMode == 3 && imgUv.x < uSplitX) {
    vec3 orig = texture(uColor, imgUv).rgb * mix(0.90, 1.0, vig);
    if (abs(imgUv.x - uSplitX) < px.x * 2.0) orig = vec3(0.96, 0.62, 0.04);
    fragColor = vec4(orig, 1.0);
    return;
  }

  // Edge-aware golden-angle Poisson disc bokeh (locked sharp inside Label Guard mask)
  float cocBase = uProductSafe > 0.5
    ? max(0.0, labelDepth - depth - 0.05) * uAperture * 0.90
    : abs(depth - uFocusZ) * uAperture;
  float coc = cocBase * (1.0 - pMask);
  vec3 col = baseCol;
  if (coc > 0.004) {
    float radius = coc * minDim * 0.036;
    vec3 acc = baseCol;
    float wSum = 1.0;
    const float GOLDEN = 2.39996323;
    for (int i = 1; i <= 18; i++) {
      float fi = float(i);
      float rr = sqrt(fi / 18.0) * radius;
      float ang = fi * GOLDEN;
      vec2 ofs = vec2(cos(ang), sin(ang)) * rr * px;
      vec2 sUv = clamp(uv + ofs, 0.002, 0.998);
      float sd = sampleDepth(sUv);
      float w = exp(-abs(sd - depth) * 14.0);
      acc += texture(uColor, sUv).rgb * w;
      wSum += w;
    }
    col = acc / wSum;
  }

  // Atmospheric depth mist (attenuated on protected label so print contrast remains crisp)
  float mistFactor = uMistDensity * (1.0 - pMask * 0.92);
  float fogAmt = clamp((1.0 - depth) * (1.0 - depth) * mistFactor * 0.85, 0.0, 0.9);
  col = mix(col, uMistColor, fogAmt);

  // Continuous Z-depth occluded typography layer (skipped over protected product labels in Product-Safe mode)
  if (uTextEnabled > 0.5 && uProductSafe < 0.5) {
    vec2 tUv = centered - uCam * (uTextZ - uFocusZ) * uParallax * 0.9;
    if (tUv.x >= 0.0 && tUv.x <= 1.0 && tUv.y >= 0.0 && tUv.y <= 1.0) {
      vec4 txt = texture(uText, tUv);
      float occ = smoothstep(uTextZ - 0.04, uTextZ + 0.04, depth);
      float alpha = txt.a * uTextOpacity * (1.0 - occ);
      vec3 textRgb = txt.a > 0.001 ? txt.rgb / max(txt.a, 0.001) : vec3(0.0);
      col = mix(col, clamp(textRgb, 0.0, 1.0), alpha);
    }
  }

  // 3D virtual key + rim relighting from estimated Sobel depth normals
  vec3 fragPos = vec3(uv.x * imgAspect, uv.y, depth * 0.45);
  vec3 lightPosA = vec3(uLightPos.x * imgAspect, uLightPos.y, uLightPos.z);
  vec3 lightVec = lightPosA - fragPos;
  float dist = length(lightVec);
  vec3 L = lightVec / max(dist, 1e-4);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 hv = L + V;
  vec3 H = length(hv) > 1e-4 ? normalize(hv) : V;
  float atten = 1.0 / (1.0 + dist * dist * 0.9);

  float diff = max(dot(normal, L), 0.0);
  float spec = pow(max(dot(normal, H), 1e-4), 28.0) * uSpecular;
  float fresnel = pow(max(1.0 - max(dot(normal, V), 0.0), 1e-4), 2.5);

  // Suppress rim backlight on bright/pure-white studio backdrops & avoid blue halo cast
  vec3 lumaW = vec3(0.299, 0.587, 0.114);
  vec2 rp = px * 6.0;
  float lC = dot(texture(uColor, uv).rgb, lumaW);
  float lL = dot(texture(uColor, clamp(uv - vec2(rp.x, 0.0), 0.002, 0.998)).rgb, lumaW);
  float lR = dot(texture(uColor, clamp(uv + vec2(rp.x, 0.0), 0.002, 0.998)).rgb, lumaW);
  float lU = dot(texture(uColor, clamp(uv - vec2(0.0, rp.y), 0.002, 0.998)).rgb, lumaW);
  float lD = dot(texture(uColor, clamp(uv + vec2(0.0, rp.y), 0.002, 0.998)).rgb, lumaW);
  float localMaxLuma = max(lC, max(max(lL, lR), max(lU, lD)));
  float brightBgSuppress = 1.0 - smoothstep(0.64, 0.84, localMaxLuma);

  vec3 rimTint = uProductSafe > 0.5 ? vec3(1.0) : mix(vec3(1.0), uLightColor, 0.40);
  float rim = fresnel * uRimIntensity * smoothstep(0.42, 0.75, depth) * brightBgSuppress * (1.0 - pMask);

  vec3 sceneLit = col * (uAmbient + diff * uLightColor * uLightIntensity * atten * 0.95)
                + uLightColor * spec * uLightIntensity * atten * 0.42
                + rimTint * rim * 0.45;

  // Inside protected label region, keep exact neutral ink exposure & subtle micro-sheen only
  vec3 labelLit = baseCol * (1.0 + (diff * atten - 0.35) * uLightIntensity * 0.08)
                + uLightColor * spec * uLightIntensity * atten * 0.04;
  vec3 lit = mix(sceneLit, clamp(labelLit, 0.0, 1.0), pMask);

  // Split divider line
  if (uViewMode == 3 && abs(imgUv.x - uSplitX) < px.x * 2.0) {
    lit = vec3(0.96, 0.62, 0.04);
  }

  // Optional Label Guard outline preview (hidden automatically during exports)
  if (uProductSafe > 0.5 && uShowProtectOverlay > 0.5) {
    bool inX = centered.x >= uProtectRect.x && centered.x <= uProtectRect.z;
    bool inY = centered.y >= uProtectRect.y && centered.y <= uProtectRect.w;
    bool onBorder = (inY && (abs(centered.x - uProtectRect.x) < px.x * 2.5 || abs(centered.x - uProtectRect.z) < px.x * 2.5))
                 || (inX && (abs(centered.y - uProtectRect.y) < px.y * 2.5 || abs(centered.y - uProtectRect.w) < px.y * 2.5));
    if (onBorder) {
      float dash = step(0.5, fract((centered.x + centered.y) * 28.0));
      lit = mix(lit, vec3(0.20, 0.83, 0.60), dash * 0.9);
    }
  }

  // Subtle focus reticle ring after click-to-refocus
  if (uShowReticle > 0.5) {
    vec2 diffP = (imgUv - uReticlePos) * uImageSize;
    float rDist = length(diffP);
    float ringR = minDim * 0.032;
    float ringW = max(1.2, minDim * 0.0022);
    if (abs(rDist - ringR) < ringW || rDist < max(2.0, ringW * 1.4)) {
      lit = mix(lit, vec3(0.98, 0.75, 0.14), 0.88);
    }
  }

  // Zero vignette darkening on protected product labels
  float finalVig = mix(mix(0.90, 1.0, vig), 1.0, pMask);
  lit *= finalVig;
  fragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create WebGL shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Shader compile error';
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

export class WebGLDepthStage {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private colorTex: WebGLTexture | null = null;
  private depthTex: WebGLTexture | null = null;
  private textTex: WebGLTexture | null = null;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private fallback2d: CanvasRenderingContext2D | null = null;
  private lastColorCanvas: HTMLCanvasElement | null = null;
  private lastDepthCanvas: HTMLCanvasElement | null = null;
  private lastTextCanvas: HTMLCanvasElement | null = null;
  private lastParams: RenderParams | null = null;
  private imageWidth = 960;
  private imageHeight = 640;
  private onContextState?: (lost: boolean, message?: string) => void;
  public isWebGL2 = false;
  public lastError: string | null = null;
  public contextLost = false;

  private readonly handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.onContextState?.(true, 'WebGL2 context lost — waiting for GPU recovery...');
  };

  private readonly handleContextRestored = () => {
    this.contextLost = false;
    const ok = this.initWebGL();
    if (ok) {
      if (this.lastColorCanvas) this.setColorSource(this.lastColorCanvas);
      if (this.lastDepthCanvas) this.setDepthSource(this.lastDepthCanvas);
      if (this.lastTextCanvas) this.setTextSource(this.lastTextCanvas);
      if (this.lastParams) this.render(this.lastParams);
      this.onContextState?.(false, 'WebGL2 context restored');
    } else {
      this.onContextState?.(true, this.lastError || 'WebGL2 failed to restore');
    }
  };

  constructor(
    canvas: HTMLCanvasElement,
    onContextState?: (lost: boolean, message?: string) => void
  ) {
    this.canvas = canvas;
    this.onContextState = onContextState;
    canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    if (!this.initWebGL()) {
      this.fallback2d = canvas.getContext('2d');
    }
  }

  private initWebGL(): boolean {
    const gl = this.canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
    if (!gl) {
      this.lastError = 'WebGL2 unavailable in this browser — showing 2D preview fallback.';
      this.isWebGL2 = false;
      return false;
    }
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let prog: WebGLProgram | null = null;
    let buf: WebGLBuffer | null = null;
    try {
      vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      prog = gl.createProgram();
      if (!prog) throw new Error('Failed to create WebGL program');
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || 'Program link failed');
      }
      gl.useProgram(prog);
      gl.deleteShader(vs); vs = null;
      gl.deleteShader(fs); fs = null;

      const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
      buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      this.gl = gl;
      this.program = prog;
      this.quadBuf = buf;
      this.colorTex = this.createTexture(gl);
      this.depthTex = this.createTexture(gl);
      this.textTex = this.createTexture(gl);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.textTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

      this.uniforms.clear();
      const names = [
        'uColor', 'uDepth', 'uText', 'uResolution', 'uImageSize', 'uCam', 'uCamZoom', 'uParallax',
        'uFocusZ', 'uAperture', 'uLightPos', 'uLightColor', 'uLightIntensity',
        'uAmbient', 'uSpecular', 'uRimIntensity', 'uNormalStrength', 'uMistDensity',
        'uMistColor', 'uTextEnabled', 'uTextZ', 'uTextOpacity', 'uViewMode', 'uSplitX',
        'uShowReticle', 'uReticlePos',
        'uProductSafe', 'uProtectRect', 'uProtectFeather', 'uShowProtectOverlay',
      ];
      for (const n of names) {
        this.uniforms.set(n, gl.getUniformLocation(prog, n));
      }
      gl.uniform1i(this.uniforms.get('uColor')!, 0);
      gl.uniform1i(this.uniforms.get('uDepth')!, 1);
      gl.uniform1i(this.uniforms.get('uText')!, 2);
      this.isWebGL2 = true;
      this.lastError = null;
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (buf) gl.deleteBuffer(buf);
      if (prog) gl.deleteProgram(prog);
      this.gl = null;
      this.program = null;
      this.quadBuf = null;
      this.isWebGL2 = false;
      return false;
    }
  }

  private createTexture(gl: WebGL2RenderingContext): WebGLTexture {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  public setColorSource(source: HTMLCanvasElement) {
    this.lastColorCanvas = source;
    this.imageWidth = Math.max(1, source.width);
    this.imageHeight = Math.max(1, source.height);
    if (!this.gl || !this.colorTex || this.contextLost || this.gl.isContextLost()) return;
    if (source.width <= 0 || source.height <= 0) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  public setDepthSource(source: HTMLCanvasElement) {
    this.lastDepthCanvas = source;
    if (!this.gl || !this.depthTex || this.contextLost || this.gl.isContextLost()) return;
    if (source.width <= 0 || source.height <= 0) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  public setTextSource(source: HTMLCanvasElement) {
    this.lastTextCanvas = source;
    if (!this.gl || !this.textTex || this.contextLost || this.gl.isContextLost()) return;
    if (source.width <= 0 || source.height <= 0) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.textTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  public render(p: RenderParams) {
    this.lastParams = p;
    if (!this.gl || !this.program || this.contextLost || this.gl.isContextLost()) {
      if (this.fallback2d && this.lastColorCanvas) {
        this.fallback2d.drawImage(this.lastColorCanvas, 0, 0, this.canvas.width, this.canvas.height);
      }
      return;
    }
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);

    const modeMap: Record<ViewMode, number> = { studio: 0, depth: 1, normals: 2, split: 3 };
    gl.uniform2f(this.uniforms.get('uResolution')!, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.get('uImageSize')!, this.imageWidth, this.imageHeight);
    gl.uniform2f(this.uniforms.get('uCam')!, p.camX, p.camY);
    gl.uniform1f(this.uniforms.get('uCamZoom')!, p.camZoom);
    gl.uniform1f(this.uniforms.get('uParallax')!, p.parallaxStrength);
    gl.uniform1f(this.uniforms.get('uFocusZ')!, p.focusZ);
    gl.uniform1f(this.uniforms.get('uAperture')!, p.aperture);
    gl.uniform3f(this.uniforms.get('uLightPos')!, p.lightX, p.lightY, p.lightZ);
    gl.uniform3f(this.uniforms.get('uLightColor')!, p.lightColor[0], p.lightColor[1], p.lightColor[2]);
    gl.uniform1f(this.uniforms.get('uLightIntensity')!, p.lightIntensity);
    gl.uniform1f(this.uniforms.get('uAmbient')!, p.ambient);
    gl.uniform1f(this.uniforms.get('uSpecular')!, p.specular);
    gl.uniform1f(this.uniforms.get('uRimIntensity')!, p.rimIntensity);
    gl.uniform1f(this.uniforms.get('uNormalStrength')!, p.normalStrength);
    gl.uniform1f(this.uniforms.get('uMistDensity')!, p.mistDensity);
    gl.uniform3f(this.uniforms.get('uMistColor')!, p.mistColor[0], p.mistColor[1], p.mistColor[2]);
    gl.uniform1f(this.uniforms.get('uTextEnabled')!, p.textEnabled ? 1 : 0);
    gl.uniform1f(this.uniforms.get('uTextZ')!, p.textZ);
    gl.uniform1f(this.uniforms.get('uTextOpacity')!, p.textOpacity);
    gl.uniform1i(this.uniforms.get('uViewMode')!, modeMap[p.viewMode]);
    gl.uniform1f(this.uniforms.get('uSplitX')!, p.splitX);
    gl.uniform1f(this.uniforms.get('uShowReticle')!, p.showReticle ? 1 : 0);
    gl.uniform2f(this.uniforms.get('uReticlePos')!, p.reticleX, p.reticleY);
    gl.uniform1f(this.uniforms.get('uProductSafe')!, p.productSafe ? 1 : 0);
    gl.uniform4f(
      this.uniforms.get('uProtectRect')!,
      p.protectRect[0],
      p.protectRect[1],
      p.protectRect[2],
      p.protectRect[3]
    );
    gl.uniform1f(this.uniforms.get('uProtectFeather')!, p.protectFeather);
    gl.uniform1f(this.uniforms.get('uShowProtectOverlay')!, p.showProtectOverlay ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  public dispose() {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false);
    if (this.gl) {
      if (this.colorTex) this.gl.deleteTexture(this.colorTex);
      if (this.depthTex) this.gl.deleteTexture(this.depthTex);
      if (this.textTex) this.gl.deleteTexture(this.textTex);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.program) this.gl.deleteProgram(this.program);
    }
    this.colorTex = null;
    this.depthTex = null;
    this.textTex = null;
    this.quadBuf = null;
    this.program = null;
    this.gl = null;
    this.lastColorCanvas = null;
    this.lastDepthCanvas = null;
    this.lastTextCanvas = null;
    this.lastParams = null;
  }
}

let reusableTextCanvas: HTMLCanvasElement | null = null;

export function renderTypographyTexture(
  width: number,
  height: number,
  text: string,
  fontSizePct: number,
  yPct: number,
  color: string
): HTMLCanvasElement {
  if (!reusableTextCanvas) {
    reusableTextCanvas = document.createElement('canvas');
  }
  const c = reusableTextCanvas;
  if (c.width !== width || c.height !== height) {
    c.width = width;
    c.height = height;
  }
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);
  const clean = text.trim().toUpperCase();
  if (!clean) return c;

  let pxSize = Math.round(height * (fontSizePct / 100));
  ctx.font = `900 ${pxSize}px "Inter", system-ui, -apple-system, sans-serif`;
  const maxWidth = width * 0.9;
  const measured = ctx.measureText(clean).width;
  if (measured > maxWidth && measured > 0) {
    pxSize = Math.max(12, Math.floor(pxSize * (maxWidth / measured)));
    ctx.font = `900 ${pxSize}px "Inter", system-ui, -apple-system, sans-serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = Math.max(8, Math.round(pxSize * 0.14));
  ctx.fillStyle = color;
  ctx.fillText(clean, width / 2, (yPct / 100) * height);
  return c;
}
