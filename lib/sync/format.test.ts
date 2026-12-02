import { describe, expect, it } from 'vitest';
import { offsetLabel } from './format';

describe('sync labels', () => {
  it.each([
    [0.0004, 'in sync', ''],
    [-0.0004, 'in sync', ''],
    [0.0006, '1 ms', 'ahead'],
    [-0.25, '250 ms', 'behind'],
    [0.9994, '999 ms', 'ahead'],
    [0.9996, '1.000 s', 'ahead'],
    [-12.3456, '12.346 s', 'behind'],
  ])('labels an offset of %s s', (offset, magnitude, direction) => {
    expect(offsetLabel(offset)).toEqual({ magnitude, direction });
  });
});
