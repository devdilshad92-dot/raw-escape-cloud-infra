import { describe, expect, it } from 'vitest';
import { responsiveSrcSet } from '../src/utils/responsiveImage';

describe('responsiveSrcSet', () => {
  it('offers smaller sizes, never larger than the original, and keeps other settings', () => {
    const set = responsiveSrcSet('https://images.unsplash.com/photo-1?auto=format&fit=crop&w=1200&q=80')!;
    expect(set.split(', ').map((part) => part.split(' ')[1])).toEqual(['480w', '800w', '1200w']);
    expect(set).toContain('photo-1?auto=format&fit=crop&w=480&q=65 480w');
  });

  it('leaves single-size hosts alone', () => {
    expect(responsiveSrcSet('https://cdn.example.com/a.webp')).toBeUndefined();
    expect(responsiveSrcSet('/media/a.webp')).toBeUndefined();
    expect(responsiveSrcSet(null)).toBeUndefined();
  });
});
