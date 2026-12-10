import { describe, expect, it } from 'vitest';
import { scaledSize } from '../src/utils/idPhoto';

describe('scaledSize', () => {
  it('caps wide camera photos at 1400px keeping the aspect ratio', () => {
    expect(scaledSize(4032, 3024)).toEqual({ width: 1400, height: 1050 });
  });

  it('leaves photos that are already small untouched', () => {
    expect(scaledSize(1200, 1600)).toEqual({ width: 1200, height: 1600 });
  });
});
