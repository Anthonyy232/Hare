import { describe, expect, it } from 'vitest';
import { isShortcutKey } from './key-actions';

describe('isShortcutKey', () => {
  const keydown = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
  it('accepts a single key', () => {
    expect(isShortcutKey(keydown({ code: 'KeyD', key: 'd' }))).toBe(true);
  });
  it.each<[string, KeyboardEventInit]>([
    // Linux sends AltGr without a modifier flag.
    ['AltGr', { code: 'AltRight', key: 'AltGraph' }],
    ['the Meta key', { code: 'MetaLeft', key: 'Meta' }],
    ['a modifier combination', { code: 'KeyD', key: 'D', shiftKey: true }],
    ['a composing key', { code: 'KeyD', key: 'd', isComposing: true }],
    ['a key an input method reports as 229', { code: 'KeyD', key: 'Process', keyCode: 229 }],
    ['a key without a code', { code: '', key: 'Unidentified' }],
  ])('rejects %s', (_, init) => {
    expect(isShortcutKey(keydown(init))).toBe(false);
  });
});
