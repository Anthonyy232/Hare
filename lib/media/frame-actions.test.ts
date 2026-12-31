import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { connectFrameActions } from './frame-actions';

const post = (source: unknown, data: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { source: source as Window, data }));

describe('actions from the parent frame', () => {
  const controller = { id: 'hare-test', canSeek: true, perform: vi.fn(), press: vi.fn(), getButtonHitmap: () => [] };
  const parent = { postMessage: vi.fn() } as unknown as Window;
  let stop: () => void;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent);
    stop = connectFrameActions(() => [controller]).stop;
  });
  afterEach(() => {
    stop();
    vi.restoreAllMocks();
  });

  it('only accepts targeted button presses from the parent page', () => {
    post(parent, { __hareAction: true, action: 'faster', value: 0.5 });
    post(parent, { __hareAction: true, action: 'slower', controllerId: 'hare-test', value: 9 });
    expect(controller.perform).not.toHaveBeenCalled();
    expect(controller.press).toHaveBeenCalledWith('slower');
  });

  it('ignores actions from any other window and malformed actions', () => {
    post(window, { __hareAction: true, action: 'faster', controllerId: 'hare-test' });
    post(parent, { __hareAction: true, action: 'explode', controllerId: 'hare-test' });
    post(parent, { __hareAction: true, action: 'faster', controllerId: 5, value: 1 });
    expect(controller.perform).not.toHaveBeenCalled();
    expect(controller.press).not.toHaveBeenCalled();
  });
});

describe('dispatching a shortcut', () => {
  afterEach(() => vi.restoreAllMocks());

  it('relays to frames with media only when no local player can handle the shortcut', () => {
    const send = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    const controller = { id: 'local', canSeek: false, perform: vi.fn(), press: vi.fn(), getButtonHitmap: () => [] };
    const controllers = [controller];
    const actions = connectFrameActions(() => controllers);
    actions.updateChild(2, 'controls');
    actions.updateChild(3, 'seekable');
    expect(actions.dispatch('faster', 0.1)).toBe(true);
    expect(controller.perform).toHaveBeenCalledWith('faster', 0.1);
    expect(send).not.toHaveBeenCalled();
    controllers.pop();
    actions.updateChild(2, 'none');
    expect(actions.dispatch('faster', 0.1)).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'RELAY_FRAME',
      targets: [3],
      message: { type: 'FRAME_SHORTCUT', action: 'faster', value: 0.1 },
    });
    actions.updateChild(3, 'none');
    expect(actions.dispatch('faster', 0.1)).toBe(false);
    actions.stop();
  });

  it('routes seeks only to ready children and releases the key when metadata is lost', () => {
    const send = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    const actions = connectFrameActions(() => []);
    actions.updateChild(2, 'controls');
    actions.updateChild(3, 'seekable');
    expect(actions.dispatch('advance', 5)).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'RELAY_FRAME',
      targets: [3],
      message: { type: 'FRAME_SHORTCUT', action: 'advance', value: 5 },
    });
    actions.updateChild(3, 'controls');
    expect(actions.dispatch('rewind', 5)).toBe(false);
    expect(actions.dispatch('faster', 0.1)).toBe(true);
    actions.stop();
  });
});
