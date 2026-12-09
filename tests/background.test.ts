import { describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import background from '../entrypoints/background';

describe('background worker', () => {
  it('registers every browser listener synchronously, in its first turn', () => {
    fakeBrowser.reset();
    const registrations = [
      fakeBrowser.runtime.onMessage,
      fakeBrowser.runtime.onConnect,
      fakeBrowser.runtime.onStartup,
      fakeBrowser.tabs.onRemoved,
      fakeBrowser.webRequest.onCompleted,
      fakeBrowser.webNavigation.onCommitted,
    ].map(event => vi.spyOn(event, 'addListener').mockImplementation(() => {}));

    expect(background.main()).toBeUndefined();

    for (const addListener of registrations) expect(addListener).toHaveBeenCalled();
  });
});
