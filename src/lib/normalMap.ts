function createPixelBuffer(
  data: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
): ImageData {
  if (typeof ImageData !== 'undefined') {
    return new ImageData(data, width, height);
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

export interface NormalMapOptions {
  bevelDepth: number; // 0..1 silhouette pillowing strength
  surfaceDetail: number; // 0..1 luminance relief detail
  invertY: boolean; // false = OpenGL / Godot (+Y up), true = DirectX / Unity (-Y down)
}

/**
 * Generates a pixel-exact tangent-space normal map (_n.png) from a 1x pixel sprite.
 * Preserves exact binary/input alpha without bleeding normals into transparent space.
 * Inspired by Sprite Fusion Sprite Normals, @xprite/lighter, and finish_set normals.
 */
export function generatePixelNormalMap(
  src: ImageData,
  options: NormalMapOptions,
): ImageData {
  const { width, height, data } = src;
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);

  const mask = new Uint8Array(total);
  const lum = new Float32Array(total);

  for (let i = 0; i < total; i += 1) {
    const off = i * 4;
    const a = data[off + 3];
    if (a > 0) {
      mask[i] = 1;
      lum[i] =
        (0.299 * data[off] + 0.587 * data[off + 1] + 0.114 * data[off + 2]) /
        255;
    }
  }

  // Two-pass Chamfer (3-4) distance transform from transparent boundary for smooth 3D volume pillowing
  const INF = 1e6;
  const dist = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    dist[i] = mask[i] ? INF : 0;
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) d = Math.min(d, dist[idx - width] + 1);
      if (x > 0 && y > 0) d = Math.min(d, dist[idx - width - 1] + 1.4142);
      if (x < width - 1 && y > 0) {
        d = Math.min(d, dist[idx - width + 1] + 1.4142);
      }
      dist[idx] = d;
    }
  }

  let maxDist = 1;
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const idx = y * width + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x < width - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < height - 1) d = Math.min(d, dist[idx + width] + 1);
      if (x < width - 1 && y < height - 1) {
        d = Math.min(d, dist[idx + width + 1] + 1.4142);
      }
      if (x > 0 && y < height - 1) {
        d = Math.min(d, dist[idx + width - 1] + 1.4142);
      }
      dist[idx] = d;
      if (d < INF && d > maxDist) {
        maxDist = d;
      }
    }
  }

  // Construct height field combining spherical silhouette bevel + luminance surface detail
  const heightField = new Float32Array(total);
  const bevelRadius = Math.max(2, Math.min(maxDist, Math.max(width, height) * 0.18));
  const bevelW = Math.max(0, Math.min(1, options.bevelDepth));
  const detailW = Math.max(0, Math.min(1, options.surfaceDetail));

  for (let i = 0; i < total; i += 1) {
    if (!mask[i]) {
      heightField[i] = 0;
      continue;
    }
    const t = Math.min(1, dist[i] / bevelRadius);
    // Spherical pillow profile: steep near silhouette edge, smooth across interior
    const pillow = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    heightField[i] = pillow * bevelW * 1.45 + lum[i] * detailW * 0.9;
  }

  const sampleH = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    return heightField[cy * width + cx];
  };

  const ySign = options.invertY ? -1 : 1;
  const slopeGain = 2.6;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const off = idx * 4;
      const alpha = data[off + 3];
      if (alpha === 0) {
        out[off] = 128;
        out[off + 1] = 128;
        out[off + 2] = 255;
        out[off + 3] = 0;
        continue;
      }

      // 3x3 Sobel gradient on combined height field
      const tl = sampleH(x - 1, y - 1);
      const tc = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const ml = sampleH(x - 1, y);
      const mr = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const bc = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dX = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * 0.25 * slopeGain;
      const dY = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 0.25 * slopeGain;

      let nx = -dX;
      let ny = dY * ySign;
      let nz = 1.0;

      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      out[off] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      out[off + 1] = Math.max(
        0,
        Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)),
      );
      out[off + 2] = Math.max(
        0,
        Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)),
      );
      out[off + 3] = alpha;
    }
  }

  return createPixelBuffer(out, width, height);
}

interface DecodedPixelCacheEntry {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

const decodedImageCache = new WeakMap<HTMLImageElement, DecodedPixelCacheEntry>();
const relitOutputCache = new WeakMap<HTMLCanvasElement, ImageData>();
let relitReadCanvas: HTMLCanvasElement | null = null;
let relitReadCtx: CanvasRenderingContext2D | null = null;

function readSourcePixels(
  source: HTMLImageElement | HTMLCanvasElement,
  w: number,
  h: number,
): Uint8ClampedArray | null {
  if (source instanceof HTMLImageElement) {
    const cached = decodedImageCache.get(source);
    if (cached && cached.w === w && cached.h === h) {
      return cached.data;
    }
  }

  if (!relitReadCanvas) {
    relitReadCanvas = document.createElement('canvas');
    relitReadCtx = relitReadCanvas.getContext('2d', {
      colorSpace: 'srgb',
      willReadFrequently: true,
    });
  }
  if (!relitReadCanvas || !relitReadCtx) return null;

  if (relitReadCanvas.width !== w || relitReadCanvas.height !== h) {
    relitReadCanvas.width = w;
    relitReadCanvas.height = h;
  }
  relitReadCtx.clearRect(0, 0, w, h);
  relitReadCtx.imageSmoothingEnabled = false;
  relitReadCtx.drawImage(source, 0, 0, w, h);
  const data = relitReadCtx.getImageData(0, 0, w, h).data;

  if (source instanceof HTMLImageElement && source.complete && source.naturalWidth > 0) {
    decodedImageCache.set(source, { w, h, data });
  }
  return data;
}

/**
 * Software 2.5D relighting helper for crisp pixel-art dynamic lighting previews
 * using albedo + pixel-exact normal map.
 */
export function renderRelitFrameToCanvas(
  albedo: HTMLImageElement | HTMLCanvasElement,
  normalMap: HTMLImageElement | HTMLCanvasElement,
  targetCanvas: HTMLCanvasElement,
  lightDir: { x: number; y: number; z: number },
  invertY: boolean,
): void {
  const w =
    albedo instanceof HTMLImageElement
      ? albedo.naturalWidth || albedo.width
      : albedo.width;
  const h =
    albedo instanceof HTMLImageElement
      ? albedo.naturalHeight || albedo.height
      : albedo.height;
  if (w <= 0 || h <= 0) return;

  if (targetCanvas.width !== w || targetCanvas.height !== h) {
    targetCanvas.width = w;
    targetCanvas.height = h;
  }

  const outCtx = targetCanvas.getContext('2d', {
    colorSpace: 'srgb',
    willReadFrequently: true,
  });
  if (!outCtx) return;

  const aData = readSourcePixels(albedo, w, h);
  const nData = readSourcePixels(normalMap, w, h);
  if (!aData || !nData) return;

  const lLen = Math.hypot(lightDir.x, lightDir.y, lightDir.z) || 1;
  const lx = lightDir.x / lLen;
  const ly = lightDir.y / lLen;
  const lz = lightDir.z / lLen;

  // Hoist constant Blinn-Phong half-vector once outside the pixel loop.
  const hLen = Math.hypot(lx, ly, lz + 1) || 1;
  const hx = lx / hLen;
  const hy = ly / hLen;
  const hz = (lz + 1) / hLen;

  let out = relitOutputCache.get(targetCanvas);
  if (!out || out.width !== w || out.height !== h) {
    out = outCtx.createImageData(w, h);
    relitOutputCache.set(targetCanvas, out);
  }
  const dst = out.data;

  const ambient = 0.34;
  const diffuseGain = 0.88;
  const inv255x2 = 2 / 255;
  const totalPixels = w * h;

  for (let i = 0; i < totalPixels; i += 1) {
    const off = i * 4;
    const alpha = aData[off + 3];
    if (alpha === 0) {
      dst[off] = 0;
      dst[off + 1] = 0;
      dst[off + 2] = 0;
      dst[off + 3] = 0;
      continue;
    }

    const nx = nData[off] * inv255x2 - 1;
    const nyRaw = nData[off + 1] * inv255x2 - 1;
    const ny = invertY ? -nyRaw : nyRaw;
    const nz = nData[off + 2] * inv255x2 - 1;

    const ndotl = Math.max(0, nx * lx + ny * ly + nz * lz);
    // Discrete toon/pixel stepped lighting + warm key / cool shadow tint
    const stepped = Math.round(ndotl * 5) / 5;
    const shade = ambient + stepped * diffuseGain;

    // Subtle specular glint for 2.5D feel
    const ndoth = Math.max(0, nx * hx + ny * hy + nz * hz);
    const spec = ndoth > 0.88 ? 28 : 0;

    // Warm key / cool shadow shift
    const warmR = 1 + stepped * 0.08;
    const coolB = 1 + (1 - stepped) * 0.14;

    dst[off] = Math.max(
      0,
      Math.min(255, Math.round(aData[off] * shade * warmR + spec)),
    );
    dst[off + 1] = Math.max(
      0,
      Math.min(255, Math.round(aData[off + 1] * shade + spec * 0.92)),
    );
    dst[off + 2] = Math.max(
      0,
      Math.min(255, Math.round(aData[off + 2] * shade * coolB + spec * 0.8)),
    );
    dst[off + 3] = alpha;
  }

  outCtx.putImageData(out, 0, 0);
}
