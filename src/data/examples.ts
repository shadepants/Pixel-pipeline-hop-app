import { resolveExampleAssetUrl } from '../lib/gstaticUrl.ts';
import type { ExamplePack } from '../types.ts';

export function buildExamplePaths(
  slug: string,
  baseOverride?: string,
): ExamplePack['paths'] {
  const base = `/examples/${slug}`;
  return {
    get source() {
      return resolveExampleAssetUrl(`${base}/source.png`, baseOverride);
    },
    get idle() {
      return resolveExampleAssetUrl(`${base}/idle.png`, baseOverride);
    },
    get walk1() {
      return resolveExampleAssetUrl(`${base}/walk1.png`, baseOverride);
    },
    get walk2() {
      return resolveExampleAssetUrl(`${base}/walk2.png`, baseOverride);
    },
    get jump() {
      return resolveExampleAssetUrl(`${base}/jump.png`, baseOverride);
    },
    get sheet() {
      return resolveExampleAssetUrl(`${base}/sheet.png`, baseOverride);
    },
    get atlas() {
      return resolveExampleAssetUrl(`${base}/atlas.json`, baseOverride);
    },
  };
}

export function getPreloadedExamples(
  baseOverride?: string,
): readonly ExamplePack[] {
  return [
    {
      id: 'teacup-crab',
      name: 'Teacup crab',
      view: 'platformer',
      paths: buildExamplePaths('teacup-crab', baseOverride),
    },
    {
      id: 'lantern-frog',
      name: 'Lantern frog',
      view: 'isometric',
      paths: buildExamplePaths('lantern-frog', baseOverride),
    },
    {
      id: 'origami-fox',
      name: 'Origami fox',
      view: 'top-down',
      paths: buildExamplePaths('origami-fox', baseOverride),
    },
  ] as const;
}

export const PRELOADED_EXAMPLES: readonly ExamplePack[] = getPreloadedExamples();

export const DEFAULT_EXAMPLE = PRELOADED_EXAMPLES[0];
