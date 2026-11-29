import { describe, expect, it } from 'vitest';
import { siteLabelFor } from './hostname';

describe('site label', () => {
  it.each([
    ['https://www.example.com/watch', 'www.example.com'],
    ['file:///C:/videos/clip.mp4', 'Local file'],
    ['', 'Browser page'],
    ['about:blank', 'Current tab'],
  ])('labels %s as %s', (url, label) => {
    expect(siteLabelFor(url)).toBe(label);
  });
});
