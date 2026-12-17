import { describe, expect, it } from 'vitest';
import { getGuide, getGuides, getGuidesByCategory } from './help';

describe('help guides', () => {
  const guides = getGuides();

  it('loads every guide with complete frontmatter', () => {
    expect(guides.length).toBe(15);
    for (const g of guides) {
      expect(g.title, g.slug).not.toBe(g.slug);
      expect(g.summary, g.slug).not.toBe('');
      expect(g.order, g.slug).not.toBe(999);
      expect(g.body, g.slug).toMatch(/## Steps/);
    }
  });

  it('lists sections in reading order', () => {
    expect(getGuidesByCategory().map((s) => s.category)).toEqual([
      'Getting started',
      'Explore',
      'Trips',
      'Account & privacy',
    ]);
  });

  it('only links to guides that exist', () => {
    for (const g of guides) {
      for (const [, slug] of g.body.matchAll(/\]\(\/help\/([a-z0-9-]+)\)/g)) {
        expect(getGuide(slug), `${g.slug} → ${slug}`).toBeDefined();
      }
    }
  });
});
