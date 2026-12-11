const GSTATIC_ORIGIN = 'https://www.gstatic.com';
export const DEFAULT_GSTATIC_BASE_URL =
  'https://www.gstatic.com/aistudio/starter-apps/sprite_hop_f4a9dfdad9';
const SAFE_GSTATIC_PATH_RE = /^\/[a-zA-Z0-9._~/-]+$/;
const UNSAFE_RAW_URL_CHARS_RE = /[\s\u0000-\u001f\u007f%\\?#"'<>`]/;

const META_GSTATIC_LINE_RE =
  /(?:^|\r?\n)[ \t]*<meta\b[^>]*\bname\s*=\s*(?:"gstatic-base-url"|'gstatic-base-url'|gstatic-base-url)[^>]*>[ \t]*(?=\r?\n|$)/gi;
const META_GSTATIC_TAG_GLOBAL_RE =
  /<meta\b[^>]*\bname\s*=\s*(?:"gstatic-base-url"|'gstatic-base-url'|gstatic-base-url)[^>]*>/gi;
const META_GSTATIC_TAG_RE =
  /<meta\b[^>]*\bname\s*=\s*(?:"gstatic-base-url"|'gstatic-base-url'|gstatic-base-url)[^>]*>/i;
const CONTENT_ATTR_RE = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

const LINK_TAG_RE = /<link\b[^>]*>/gi;
const REL_PRELOAD_RE = /\brel\s*=\s*(?:"preload"|'preload'|preload(?=\s|\/?>))/i;
const HREF_ATTR_RE = /(\bhref\s*=\s*)(?:"([^"]*)"|'([^']*)')/i;
const PRELOAD_EXAMPLE_HREF_RE =
  /^(?:https:\/\/www\.gstatic\.com\/[^"'<>]+)?(\/examples\/teacup-crab\/(?:source|idle)\.png)$/i;
const CROSSORIGIN_ATTR_RE =
  /\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+))?/i;

export function normalizeGstaticBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (UNSAFE_RAW_URL_CHARS_RE.test(trimmed)) return '';
  if (trimmed.slice(0, 8).toLowerCase() !== 'https://') return '';

  const afterScheme = trimmed.slice(8);
  const slashIdx = afterScheme.indexOf('/');
  if (slashIdx <= 0) return '';

  const rawAuthority = afterScheme.slice(0, slashIdx);
  if (rawAuthority.toLowerCase() !== 'www.gstatic.com') return '';

  const rawPath = afterScheme.slice(slashIdx);
  const cleanPath = rawPath.replace(/\/+$/, '');
  if (cleanPath.length <= 1) return '';
  if (!SAFE_GSTATIC_PATH_RE.test(cleanPath)) return '';
  if (cleanPath.includes('//')) return '';

  const segments = cleanPath.slice(1).split('/');
  if (segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..')) {
    return '';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'www.gstatic.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return '';
  }

  if (parsed.pathname.replace(/\/+$/, '') !== cleanPath) {
    return '';
  }

  return `${GSTATIC_ORIGIN}${cleanPath}`;
}

export function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function extractGstaticBaseFromHtml(html: string): string {
  const tagMatch = html.match(META_GSTATIC_TAG_RE);
  if (!tagMatch) return '';
  const contentMatch = tagMatch[0].match(CONTENT_ATTR_RE);
  const rawContent = contentMatch?.[1] ?? contentMatch?.[2] ?? '';
  return normalizeGstaticBaseUrl(rawContent);
}

function rewritePreloadLinkTag(tag: string, base: string): string {
  if (!REL_PRELOAD_RE.test(tag)) return tag;
  const hrefMatch = tag.match(HREF_ATTR_RE);
  if (!hrefMatch) return tag;

  const currentHref = hrefMatch[2] ?? hrefMatch[3] ?? '';
  const exampleMatch = currentHref.match(PRELOAD_EXAMPLE_HREF_RE);
  if (!exampleMatch) return tag;

  const relPath = exampleMatch[1];
  const nextHref = base ? `${base}${relPath}` : relPath;
  const escapedHref = escapeHtmlAttribute(nextHref);

  let updated = tag.replace(
    HREF_ATTR_RE,
    (_m, prefix: string) => `${prefix}"${escapedHref}"`,
  );

  if (CROSSORIGIN_ATTR_RE.test(updated)) {
    updated = updated.replace(
      CROSSORIGIN_ATTR_RE,
      () => 'crossorigin="anonymous"',
    );
  } else if (updated.endsWith('/>')) {
    updated = updated.replace(/\s*\/>$/, () => ' crossorigin="anonymous" />');
  } else {
    updated = updated.replace(/\s*>$/, () => ' crossorigin="anonymous">');
  }

  return updated;
}

export function injectGstaticIntoHtml(
  html: string,
  rawBaseUrl: unknown,
): string {
  const base = normalizeGstaticBaseUrl(rawBaseUrl);

  // Strip any existing or stale gstatic-base-url meta tags before reinjecting.
  let result = html.replace(META_GSTATIC_LINE_RE, '');
  result = result.replace(META_GSTATIC_TAG_GLOBAL_RE, '');

  // Rewrite the two default example preload links and enforce crossorigin="anonymous".
  result = result.replace(LINK_TAG_RE, (tag) =>
    rewritePreloadLinkTag(tag, base),
  );

  if (base) {
    const metaTag = `<meta name="gstatic-base-url" content="${escapeHtmlAttribute(base)}" />`;
    if (/<\/head>/i.test(result)) {
      result = result.replace(
        /([ \t]*)(<\/head>)/i,
        (_m, indent: string, closeTag: string) =>
          `${indent}  ${metaTag}\n${indent}${closeTag}`,
      );
    } else {
      result = `${metaTag}\n${result}`;
    }
  }

  return result;
}

function readBuildTimeGstaticBaseUrl(): string {
  try {
    const raw =
      typeof import.meta !== 'undefined' &&
      import.meta.env &&
      typeof import.meta.env.VITE_GSTATIC_BASE_URL === 'string'
        ? import.meta.env.VITE_GSTATIC_BASE_URL
        : undefined;
    if (raw !== undefined) {
      return normalizeGstaticBaseUrl(raw);
    }
  } catch {
    // Ignore missing import.meta.env outside Vite runtime.
  }
  return DEFAULT_GSTATIC_BASE_URL;
}

export function readRuntimeGstaticBaseUrl(): string {
  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
    const meta = document.querySelector('meta[name="gstatic-base-url"]');
    if (meta) {
      return normalizeGstaticBaseUrl(meta.getAttribute('content'));
    }
  }
  return readBuildTimeGstaticBaseUrl();
}

export function resolveExampleAssetUrl(
  assetPath: string,
  baseOverride?: string,
): string {
  const trimmed = assetPath.trim();
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;

  // Atlas JSON manifests always stay strictly local relative paths.
  if (normalizedPath.toLowerCase().endsWith('.json')) {
    return normalizedPath;
  }

  if (
    !normalizedPath.startsWith('/examples/') ||
    !normalizedPath.toLowerCase().endsWith('.png')
  ) {
    return normalizedPath;
  }

  const base =
    baseOverride !== undefined
      ? normalizeGstaticBaseUrl(baseOverride)
      : readRuntimeGstaticBaseUrl();

  return base ? `${base}${normalizedPath}` : normalizedPath;
}
