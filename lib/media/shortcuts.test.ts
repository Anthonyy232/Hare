import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyBinding } from '../keybinds/key-actions';
import { DEFAULT_SETTINGS } from '../settings/schema';
import { listenForShortcuts } from './shortcuts';

describe('keyboard ownership', () => {
  const controller = { id: 'hare-test', perform: vi.fn(), press: vi.fn(), getButtonHitmap: () => [] };
  let controllers: (typeof controller)[];
  let bindings: KeyBinding[];
  let stop: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    document.designMode = 'off';
    controllers = [controller];
    bindings = DEFAULT_SETTINGS.keyBindings;
    stop = listenForShortcuts(
      () => controllers,
      () => bindings,
    );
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
  it.each(['input', 'textarea', 'select'])('ignores %s', tag => {
    const element = document.createElement(tag);
    document.body.append(element);
    press(element);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it.each(['', 'true', 'plaintext-only'])('ignores descendants of contenteditable=%s', editable => {
    document.body.innerHTML = `<div contenteditable="${editable}"><span>Typing</span></div>`;
    press(document.querySelector('span')!);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it.each(['textbox', 'searchbox', 'combobox'])('ignores descendants of role=%s', role => {
    document.body.innerHTML = `<div role="${role}"><span>Typing</span></div>`;
    press(document.querySelector('span')!);
    expect(controller.perform).not.toHaveBeenCalled();
  });
  it('ignores keys an input method is still composing', () => {
    press(document.body, { keyCode: 229 });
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
    vi.spyOn(window, 'frames', 'get').mockReturnValue({ length: 0 } as unknown as Window);
    bindings = [{ action: 'faster', key: 'KeyD', value: 0.1, force: true }];
    expect(press(document.body).defaultPrevented).toBe(false);
  });
});
