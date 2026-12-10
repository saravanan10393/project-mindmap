const cache = new Map<string, number>();
let ctx: CanvasRenderingContext2D | null = null;

/** Rendered width of a single line of text in the given CSS font. */
export function measureText(text: string, font: string): number {
  const key = `${font}|${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  ctx ??= document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * 8;
  ctx.font = font;
  const w = ctx.measureText(text).width;
  if (cache.size > 20_000) cache.clear();
  cache.set(key, w);
  return w;
}

/** Widths measured before the web fonts arrived are wrong; forget them. */
export const resetMeasurements = () => cache.clear();
