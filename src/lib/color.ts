// Colour helpers. Hex values are 6-digit, without '#', as in GTFS.

function luminance(hex: string): number {
  const ch = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = ch.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours (1 – 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The feed's route_text_color, unless it's hard to read on route_color (e.g.
 * route 25: white on yellow). Then pick near-black or white, whichever reads
 * better. 3:1 is WCAG's minimum for large/bold text, which route chips are.
 */
export function readableTextColor(bg: string, preferred: string): string {
  if (/^[0-9a-f]{6}$/i.test(bg) && /^[0-9a-f]{6}$/i.test(preferred) && contrastRatio(bg, preferred) >= 3) {
    return preferred;
  }
  if (!/^[0-9a-f]{6}$/i.test(bg)) return preferred;
  return contrastRatio(bg, '18181B') >= contrastRatio(bg, 'FFFFFF') ? '18181B' : 'FFFFFF';
}
