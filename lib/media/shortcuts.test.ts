import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyBinding } from '../keybinds/key-actions';
import { DEFAULT_SETTINGS } from '../settings/schema';
import { connectFrameActions } from './frame-actions';
import { listenForShortcuts } from './shortcuts';

describe('keyboard ownership', () => {
  const controller = { id: 'hare-test', canSeek: true, perform: vi.fn(), press: vi.fn(), getButtonHitmap: () => [] };
  let controllers: (typeof controller)[];
  let bindings: KeyBinding[];
  let stop: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    document.designMode = 'off';
    controllers = [controller];
    bindings = DEFAULT_SETTINGS.keyBindings;
    const actions = connectFrameActions(() => controllers);
    const stopKeys = listenForShortcuts(actions.dispatch, () => bindings);
    stop = () => {
      stopKeys();
      actions.stop();
    };
  });
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
  });
  function press(target: Element, options: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      code: 'KeyD',
      key: 'd',
      bubbles: true,
      cancelable: true,
      composed: true,
      ...options,
    });
    target.dispatchEvent(event);
    return event;
  }
  it('runs ordinary shortcuts', () => {
    press(document.body);
    expect(controller.perform).toHaveBeenCalledWith('faster', 0.1);
  });
  it('ignores form fields', () => {
    const element = document.createElement('input');
    document.body.append(element);
    press(element);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it.each(['', 'plaintext-only'])('ignores descendants of contenteditable=%s', editable => {
    document.body.innerHTML = `<div contenteditable="${editable}"><span>Typing</span></div>`;
    press(document.querySelector('span')!);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it('ignores descendants of text box roles', () => {
    document.body.innerHTML = `<div role="textbox"><span>Typing</span></div>`;
    press(document.querySelector('span')!);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it('ignores pages in design mode', () => {
    document.designMode = 'on';
    press(document.body);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it('never matches an unbound shortcut to a key without a code', () => {
    bindings = [{ action: 'faster', key: '', value: 0.1, force: true }];
    expect(press(document.body, { code: '' }).defaultPrevented).toBe(false);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it('does not flicker visibility on held shortcuts', () => {
    press(document.body, { code: 'KeyV', repeat: true });
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it('keeps a held override from the site without repeating a toggle', () => {
    bindings = [{ action: 'display', key: 'ArrowRight', value: 0, force: true }];
    const pageHandler = vi.fn();
    document.addEventListener('keydown', pageHandler);
    const key = { code: 'ArrowRight' };
    const initial = press(document.body, key);
    const held = press(document.body, { ...key, repeat: true });
    document.removeEventListener('keydown', pageHandler);
    expect(initial.defaultPrevented).toBe(true);
    expect(held.defaultPrevented).toBe(true);
    expect(pageHandler).not.toHaveBeenCalled();
    expect(controller.perform).toHaveBeenCalledExactlyOnceWith('display', 0);
  });
  it.each(['keyup', 'blur'])('releases a held override on %s', event => {
    bindings = [{ action: 'reset', key: 'KeyR', value: 1, force: true }];
    const key = { code: 'KeyR', repeat: true };
    expect(press(document.body, key).defaultPrevented).toBe(false);
    press(document.body, { code: 'KeyR' });
    expect(press(document.body, key).defaultPrevented).toBe(true);
    window.dispatchEvent(event === 'blur' ? new Event('blur') : new KeyboardEvent('keyup', key));
    expect(press(document.body, key).defaultPrevented).toBe(false);
  });
  it('leaves typing and modified repeats alone even while an override is held', () => {
    bindings = [{ action: 'display', key: 'KeyV', value: 0, force: true }];
    const key = { code: 'KeyV', repeat: true };
    press(document.body, { code: 'KeyV' });
    const input = document.body.appendChild(document.createElement('input'));
    expect(press(input, key).defaultPrevented).toBe(false);
    expect(press(document.body, { ...key, ctrlKey: true }).defaultPrevented).toBe(false);
    expect(controller.perform).toHaveBeenCalledTimes(1);
  });
  it.each([
    [false, false],
    [true, true],
  ])('with force=%s, takes the key from the page: %s', (force, taken) => {
    bindings = [{ action: 'faster', key: 'KeyD', value: 0.1, force }];
    const pageHandler = vi.fn();
    document.addEventListener('keydown', pageHandler);
    const event = press(document.body);
    document.removeEventListener('keydown', pageHandler);
    expect(controller.perform).toHaveBeenCalledWith('faster', 0.1);
    expect(event.defaultPrevented).toBe(taken);
    expect(pageHandler).toHaveBeenCalledTimes(taken ? 0 : 1);
  });
  it('leaves forced keys to the page when nothing handles them', () => {
    controllers = [];
    bindings = [{ action: 'faster', key: 'KeyD', value: 0.1, force: true }];
    expect(press(document.body).defaultPrevented).toBe(false);
  });
});
