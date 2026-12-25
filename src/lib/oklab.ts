import type { PalettePresetId } from '../types.ts';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface OklabColor {
  L: number;
  a: number;
  b: number;
}

export interface PaletteEntry extends RgbColor {
  hex: string;
  oklab: OklabColor;
}

export interface PalettePreset {
  id: PalettePresetId;
  name: string;
  shortLabel: string;
  colors: readonly string[];
}

export const PALETTE_PRESETS: readonly PalettePreset[] = [
  {
    id: 'auto',
    name: 'Shared Auto (OKLab)',
    shortLabel: 'Auto Shared',
    colors: [],
  },
  {
    id: 'none',
    name: 'Full Color (No Lock)',
    shortLabel: 'Full Color',
    colors: [],
  },
  {
    id: 'cascade-16',
    name: 'Cascade Moss 16',
    shortLabel: 'Cascade 16',
    colors: [
      '#181A1F',
      '#2E3440',
      '#4C566A',
      '#8D99AE',
      '#ECE8DC',
      '#243B2E',
      '#3F6A4A',
      '#74A662',
      '#BBD37B',
      '#5C3C2E',
      '#9A6340',
      '#D69A58',
      '#7B2D26',
      '#C94A38',
      '#355C7D',
      '#6CA6C1',
    ],
  },
  {
    id: 'sweetie-16',
    name: 'Sweetie 16',
    shortLabel: 'Sweetie 16',
    colors: [
      '#1A1C2C',
      '#5D275D',
      '#B13E53',
      '#EF7D57',
      '#FFCD75',
      '#A7F070',
      '#38B764',
      '#257179',
      '#29366F',
      '#3B5DC9',
      '#41A6F6',
      '#73EFF7',
      '#F4F4F4',
      '#94B0C2',
      '#566C86',
      '#333C57',
    ],
  },
  {
    id: 'pico-8',
    name: 'PICO-8 (16)',
    shortLabel: 'PICO-8',
    colors: [
      '#000000',
      '#1D2B53',
      '#7E2553',
      '#008751',
      '#AB5236',
      '#5F574F',
      '#C2C3C7',
      '#FFF1E8',
      '#FF004D',
      '#FFA300',
      '#FFEC27',
      '#00E436',
      '#29ADFF',
      '#83769C',
      '#FF77A8',
      '#FFCCAA',
    ],
  },
  {
    id: 'endesga-32',
    name: 'Endesga 32',
    shortLabel: 'Endesga 32',
    colors: [
      '#BE4A2F',
      '#D77643',
      '#EAD4AA',
      '#E4A672',
      '#B86F50',
      '#733E39',
      '#3E2731',
      '#A22633',
      '#E43B44',
      '#F77622',
      '#FEAE34',
      '#FEE761',
      '#63C74D',
      '#3E8948',
      '#265C42',
      '#193C3E',
      '#124E89',
      '#0099DB',
      '#2CE8F5',
      '#FFFFFF',
      '#C0CBDC',
      '#8B9BB4',
      '#5A6988',
      '#3A4466',
      '#262B44',
      '#181425',
      '#FF0044',
      '#68386C',
      '#B55088',
      '#F6757A',
      '#E8B796',
      '#C28569',
    ],
  },
  {
    id: 'gameboy-4',
    name: 'GameBoy DMG (4)',
    shortLabel: 'GameBoy 4',
    colors: ['#0F380F', '#306230', '#8BAC0F', '#9BBC0F'],
  },
  {
    id: 'snes-24',
    name: '16-Bit Arcade 24',
    shortLabel: '16-Bit 24',
    colors: [
      '#141013',
      '#2B2028',
      '#4C3A45',
      '#7D6672',
      '#C2B3B8',
      '#FAF4ED',
      '#691E2D',
      '#B8333D',
      '#E86A42',
      '#F7B552',
      '#F9E582',
      '#264A32',
      '#468245',
      '#86BD54',
      '#1E375C',
      '#2F66A3',
      '#5DA9E9',
      '#A8E0F0',
      '#4D2B6E',
      '#8A4CA8',
      '#DB78B0',
      '#613825',
      '#9E623C',
      '#DEB085',
    ],
  },
  {
    id: 'custom',
    name: 'Custom (.hex / .gpl)',
    shortLabel: 'Custom',
    colors: [],
  },
];

const SRGB_TO_LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
  const v = i / 255;
  SRGB_TO_LINEAR_LUT[i] =
    v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function srgbToLinear(c: number): number {
  const idx = c | 0;
  if (idx === c && idx >= 0 && idx <= 255) {
    return SRGB_TO_LINEAR_LUT[idx];
  }
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const v =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

export function rgbToOklab(r: number, g: number, b: number): OklabColor {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function oklabToRgb(L: number, a: number, b: number): RgbColor {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return {
    r: linearToSrgb(lr),
    g: linearToSrgb(lg),
    b: linearToSrgb(lb),
  };
}

export function oklabDistSq(c1: OklabColor, c2: OklabColor): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return dL * dL + da * da + db * db;
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(hex: string): RgbColor | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  return null;
}

export function buildPaletteEntries(hexList: readonly string[]): PaletteEntry[] {
  const seen = new Set<string>();
  const entries: PaletteEntry[] = [];
  for (const raw of hexList) {
    const rgb = hexToRgb(raw);
    if (!rgb) continue;
    const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
    if (seen.has(hex)) continue;
    seen.add(hex);
    entries.push({
      ...rgb,
      hex,
      oklab: rgbToOklab(rgb.r, rgb.g, rgb.b),
    });
  }
  return entries;
}

export function findNearestPaletteEntry(
  lab: OklabColor,
  palette: readonly PaletteEntry[],
): PaletteEntry {
  let best = palette[0];
  let bestDist = Infinity;
  const { L, a, b } = lab;
  for (let i = 0; i < palette.length; i += 1) {
    const entry = palette[i];
    const dL = L - entry.oklab.L;
    const da = a - entry.oklab.a;
    const db = b - entry.oklab.b;
    const d = dL * dL + da * da + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = entry;
    }
  }
  return best;
}

function extractSharedOklabPaletteFromFreqMap(
  freqMap: Map<number, number>,
  targetColors: number,
): PaletteEntry[] {
  const k = Math.max(2, Math.min(64, Math.round(targetColors)));
  if (freqMap.size === 0) {
    return buildPaletteEntries(['#1F2024', '#FAF8F4']);
  }

  const entries = Array.from(freqMap.entries());
  if (entries.length <= k) {
    const direct: PaletteEntry[] = entries.map(([rgbKey, _w]) => {
      const r = (rgbKey >> 16) & 255;
      const g = (rgbKey >> 8) & 255;
      const b = rgbKey & 255;
      return {
        r,
        g,
        b,
        hex: rgbToHex(r, g, b),
        oklab: rgbToOklab(r, g, b),
      };
    });
    return direct.sort((a, b) => a.oklab.L - b.oklab.L);
  }

  // Deterministic furthest-point / weighted-density seeding in OKLab
  entries.sort((a, b) => b[1] - a[1]);
  const n = entries.length;
  const pL = new Float64Array(n);
  const pA = new Float64Array(n);
  const pB = new Float64Array(n);
  const pW = new Float64Array(n);
  const pWPow = new Float64Array(n);

  for (let i = 0; i < n; i += 1) {
    const rgbKey = entries[i][0];
    const w = entries[i][1];
    const lab = rgbToOklab(
      (rgbKey >> 16) & 255,
      (rgbKey >> 8) & 255,
      rgbKey & 255,
    );
    pL[i] = lab.L;
    pA[i] = lab.a;
    pB[i] = lab.b;
    pW[i] = w;
    pWPow[i] = Math.pow(w, 0.35);
  }

  const cL = new Float64Array(k);
  const cA = new Float64Array(k);
  const cB = new Float64Array(k);
  cL[0] = pL[0];
  cA[0] = pA[0];
  cB[0] = pB[0];

  const minDists = new Float64Array(n);
  minDists.fill(Infinity);

  for (let count = 1; count < k; count += 1) {
    const lastL = cL[count - 1];
    const lastA = cA[count - 1];
    const lastB = cB[count - 1];
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < n; i += 1) {
      const dL = pL[i] - lastL;
      const da = pA[i] - lastA;
      const db = pB[i] - lastB;
      const d = dL * dL + da * da + db * db;
      if (d < minDists[i]) {
        minDists[i] = d;
      }
      // Favor colors that are perceptually distinct AND meaningfully represented
      const score = minDists[i] * pWPow[i];
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    cL[count] = pL[bestIdx];
    cA[count] = pA[bestIdx];
    cB[count] = pB[bestIdx];
  }

  // Run weighted Lloyd's iterations in OKLab
  const assignments = new Int32Array(n);
  const sumL = new Float64Array(k);
  const sumA = new Float64Array(k);
  const sumB = new Float64Array(k);
  const sumW = new Float64Array(k);

  for (let iter = 0; iter < 12; iter += 1) {
    let changed = false;
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    sumW.fill(0);

    for (let i = 0; i < n; i += 1) {
      const L = pL[i];
      const a = pA[i];
      const b = pB[i];
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c += 1) {
        const dL = L - cL[c];
        const da = a - cA[c];
        const db = b - cB[c];
        const d = dL * dL + da * da + db * db;
        if (d < bestD) {
          bestD = d;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
      const w = pW[i];
      sumL[bestC] += L * w;
      sumA[bestC] += a * w;
      sumB[bestC] += b * w;
      sumW[bestC] += w;
    }

    for (let c = 0; c < k; c += 1) {
      const w = sumW[c];
      if (w > 0) {
        cL[c] = sumL[c] / w;
        cA[c] = sumA[c] / w;
        cB[c] = sumB[c] / w;
      }
    }
    if (!changed) break;
  }

  // Convert converged centroids back to sRGB and sort by lightness for clean display
  const hexes: string[] = [];
  for (let c = 0; c < k; c += 1) {
    if (sumW[c] <= 0) continue;
    const rgb = oklabToRgb(cL[c], cA[c], cB[c]);
    hexes.push(rgbToHex(rgb.r, rgb.g, rgb.b));
  }

  return buildPaletteEntries(hexes).sort((a, b) => a.oklab.L - b.oklab.L);
}

/**
 * Deterministic k-means++ palette extraction in OKLab space across all animation frames
 * so every frame in a sprite set shares one locked palette without frame-to-frame color boiling.
 */
export function extractSharedOklabPalette(
  samples: readonly RgbColor[],
  targetColors: number,
): PaletteEntry[] {
  if (samples.length === 0) {
    return buildPaletteEntries(['#1F2024', '#FAF8F4']);
  }

  const freqMap = new Map<number, number>();
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    const key = (s.r << 16) | (s.g << 8) | s.b;
    freqMap.set(key, (freqMap.get(key) ?? 0) + 1);
  }
  return extractSharedOklabPaletteFromFreqMap(freqMap, targetColors);
}

/**
 * Zero-object-allocation variant of extractSharedOklabPalette that reads opaque RGBA pixels
 * directly from ImageData buffers.
 */
export function extractSharedOklabPaletteFromBuffers(
  buffers: readonly ImageData[],
  targetColors: number,
): PaletteEntry[] {
  const freqMap = new Map<number, number>();
  for (let bIdx = 0; bIdx < buffers.length; bIdx += 1) {
    const data = buffers[bIdx].data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0) {
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        freqMap.set(key, (freqMap.get(key) ?? 0) + 1);
      }
    }
  }
  return extractSharedOklabPaletteFromFreqMap(freqMap, targetColors);
}

export interface ParsedPaletteResult {
  colors: string[];
  ignoredLines: number;
}

/**
 * Parses Lospec `.hex` files (6-digit or 3-digit `#RGB` hex per line) or GIMP/Aseprite `.gpl` palette files,
 * returning both normalized `#RRGGBB` colors and the count of ignored/unparseable lines.
 */
export function parsePaletteTextDetailed(content: string): ParsedPaletteResult {
  const lines = content.split(/\r?\n/);
  const colors: string[] = [];
  const seen = new Set<string>();
  let ignoredLines = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (
      line.startsWith('GIMP Palette') ||
      line.startsWith('Name:') ||
      line.startsWith('Columns:')
    ) {
      continue;
    }
    // Skip GPL / palette comments ("# ...", "; ...", "// ...") while allowing "#RGB" / "#RRGGBB"
    if (
      line.startsWith(';') ||
      line.startsWith('//') ||
      (line.startsWith('#') && !/^#[0-9a-fA-F]+(?:\s|$)/.test(line))
    ) {
      continue;
    }

    // Match GPL "R G B [name]" triplet first so 3-digit decimal values (e.g. "255 128 0" or "999 10 20")
    // are never misread as 3-digit #RGB shorthand.
    const gplMatch = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s|$)/);
    if (gplMatch) {
      const r = Number(gplMatch[1]);
      const g = Number(gplMatch[2]);
      const b = Number(gplMatch[3]);
      if (r <= 255 && g <= 255 && b <= 255) {
        const normalized = rgbToHex(r, g, b);
        if (!seen.has(normalized)) {
          seen.add(normalized);
          colors.push(normalized);
        }
      } else {
        ignoredLines += 1;
      }
      continue;
    }

    // Match clean 6-digit hex token (with optional trailing comment)
    const hex6Match = line.match(/^#?([0-9a-fA-F]{6})(?:\s+(?:\/\/|;|#).*|\s*)$/);
    if (hex6Match) {
      const normalized = `#${hex6Match[1].toUpperCase()}`;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        colors.push(normalized);
      }
      continue;
    }

    // Match 3-digit shorthand #RGB token (with optional trailing comment) and expand to #RRGGBB
    const hex3Match = line.match(/^#?([0-9a-fA-F]{3})(?:\s+(?:\/\/|;|#).*|\s*)$/);
    if (hex3Match) {
      const [r, g, b] = hex3Match[1].toUpperCase().split('');
      const normalized = `#${r}${r}${g}${g}${b}${b}`;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        colors.push(normalized);
      }
      continue;
    }

    ignoredLines += 1;
  }

  return { colors, ignoredLines };
}

/**
 * Parses Lospec `.hex` files (one hex color per line) or GIMP/Aseprite `.gpl` palette files.
 */
export function parsePaletteText(content: string): string[] {
  return parsePaletteTextDetailed(content).colors;
}

export function serializeHexPalette(colors: readonly string[]): string {
  return colors
    .map((c) => c.trim().replace(/^#/, '').toLowerCase())
    .filter((c) => /^[0-9a-f]{6}$/.test(c))
    .join('\n')
    .concat('\n');
}

export function serializeGplPalette(
  name: string,
  colors: readonly string[],
): string {
  const safeName = name.replace(/[\r\n]+/g, ' ').trim() || 'Sprite Hop Palette';
  const rows = [
    'GIMP Palette',
    `Name: ${safeName}`,
    'Columns: 8',
    '# Generated by Sprite Hop Pixel Pipeline (OKLab)',
  ];
  for (const hex of colors) {
    const rgb = hexToRgb(hex);
    if (!rgb) continue;
    const r = String(rgb.r).padStart(3, ' ');
    const g = String(rgb.g).padStart(3, ' ');
    const b = String(rgb.b).padStart(3, ' ');
    rows.push(`${r} ${g} ${b}\t${hex.toUpperCase()}`);
  }
  return rows.join('\n') + '\n';
}

export function getPresetColors(
  presetId: PalettePresetId,
  customHex: readonly string[],
): string[] {
  if (presetId === 'custom') {
    return [...customHex];
  }
  const preset = PALETTE_PRESETS.find((p) => p.id === presetId);
  return preset ? [...preset.colors] : [];
}
