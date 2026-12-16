import { describe, expect, it } from 'vitest';
import { contrastRatio, readableTextColor } from './color';

describe('route chip colours', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio('FFFFFF', '000000')).toBeCloseTo(21, 0);
    expect(contrastRatio('777777', '777777')).toBeCloseTo(1, 5);
  });

  it('keeps the feed text colour when readable', () => {
    expect(readableTextColor('004B8D', 'FFFFFF')).toBe('FFFFFF'); // route 6
  });

  it('swaps to dark text on light route colours', () => {
    expect(readableTextColor('FFC20E', 'FFFFFF')).toBe('18181B'); // yellow, like route 25
  });
});
