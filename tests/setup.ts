import { scheduler } from 'node:timers/promises';
import { fakeBrowser } from 'wxt/testing/fake-browser';

Object.assign(globalThis, { scheduler });
fakeBrowser.dom.openOrClosedShadowRoot = element => element.shadowRoot;

// happy-dom does not implement the browser idle callback API.
globalThis.requestIdleCallback ??= callback =>
  window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 50 }), 0);
globalThis.cancelIdleCallback ??= id => clearTimeout(id);

// Happy DOM omits these native HTMLMediaElement constants.
if (typeof HTMLMediaElement !== 'undefined' && HTMLMediaElement.HAVE_METADATA === undefined) {
  Object.assign(HTMLMediaElement, { HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3, HAVE_ENOUGH_DATA: 4 });
}
