import { isKeyAction } from '../keybinds/key-actions';
import type { HitmapButton, PointerTarget } from './controller-contracts';
import { postFrameAction } from './frame-actions';

const HITMAP_POLL_MS = 500;

type HareHitmapMessage = {
  __hareHitmap: true;
  buttons: HitmapButton[];
};

function isHareHitmapMessage(data: unknown): data is HareHitmapMessage {
  if (typeof data !== 'object' || data === null) return false;
  const d = data as Record<string, unknown>;
  if (d.__hareHitmap !== true || !Array.isArray(d.buttons) || d.buttons.length > 1000) return false;
  for (const b of d.buttons) {
    if (typeof b !== 'object' || b === null) return false;
    const btn = b as Record<string, unknown>;
    if (
      typeof btn.controllerId !== 'string' ||
      !isKeyAction(btn.action) ||
      typeof btn.x !== 'number' ||
      typeof btn.y !== 'number' ||
      typeof btn.w !== 'number' ||
      typeof btn.h !== 'number' ||
      ![btn.x, btn.y, btn.w, btn.h].every(Number.isFinite) ||
      btn.w < 0 ||
      btn.h < 0
    )
      return false;
  }
  return true;
}

export function createHitmapPublisher(getControllers: () => PointerTarget[]) {
  let lastPublishedJson = '[]';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const publish = (buttons: HitmapButton[]): void => {
    const message: HareHitmapMessage = { __hareHitmap: true, buttons };
    window.parent.postMessage(message, '*');
  };

  const refresh = (): void => {
    clearTimeout(timer);
    const buttons = getControllers().flatMap(controller => controller.getButtonHitmap());
    if (buttons.length) timer = setTimeout(refresh, HITMAP_POLL_MS);
    const json = JSON.stringify(buttons);
    if (json === lastPublishedJson) return;
    lastPublishedJson = json;
    publish(buttons);
  };

  const stop = (): void => {
    clearTimeout(timer);
    if (lastPublishedJson !== '[]') {
      lastPublishedJson = '[]';
      publish([]);
    }
  };
  return { refresh, stop };
}

export function listenForChildPointers(): () => void {
  const childHitmaps = new Map<Window, { iframe: HTMLIFrameElement; buttons: HitmapButton[] }>();
  let pointerEvents: AbortController | undefined;

  const handleMessage = (event: MessageEvent): void => {
    if (!isHareHitmapMessage(event.data)) return;
    for (const iframe of document.getElementsByTagName('iframe')) {
      const source = iframe.contentWindow;
      if (!source || source !== event.source) continue;
      if (event.data.buttons.length) {
        childHitmaps.set(source, { iframe, buttons: event.data.buttons });
        if (!pointerEvents) {
          pointerEvents = new AbortController();
          const options = { capture: true, signal: pointerEvents.signal };
          document.addEventListener('pointerdown', handleEarlyPress, options);
          document.addEventListener('mousedown', handleEarlyPress, options);
          document.addEventListener('click', handleClick, options);
        }
      } else forget(source);
      break;
    }
  };

  function forget(source: Window): void {
    if (!childHitmaps.delete(source) || childHitmaps.size) return;
    pointerEvents?.abort();
    pointerEvents = undefined;
  }

  const hitTestChildFrames = ({ clientX, clientY }: MouseEvent): { source: Window; button: HitmapButton } | null => {
    for (const [source, { iframe, buttons }] of childHitmaps) {
      if (!iframe.isConnected) {
        forget(source);
        continue;
      }
      const rect = iframe.getBoundingClientRect();
      if (
        !rect.width ||
        !rect.height ||
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      )
        continue;
      const scaleX = rect.width / (iframe.offsetWidth || rect.width);
      const scaleY = rect.height / (iframe.offsetHeight || rect.height);
      for (const button of buttons) {
        const left = rect.left + (iframe.clientLeft + button.x) * scaleX;
        const top = rect.top + (iframe.clientTop + button.y) * scaleY;
        if (
          clientX >= left &&
          clientX <= left + button.w * scaleX &&
          clientY >= top &&
          clientY <= top + button.h * scaleY
        ) {
          return { source, button };
        }
      }
    }
    return null;
  };

  // Stop host delegation (e.g. Drive's jsaction) on press, but don't preventDefault:
  // that would cancel the synthesized click we depend on.
  const handleEarlyPress = (event: MouseEvent): void => {
    if (hitTestChildFrames(event)) event.stopImmediatePropagation();
  };

  const handleClick = (event: MouseEvent): void => {
    const hit = hitTestChildFrames(event);
    if (!hit) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const { controllerId, action } = hit.button;
    postFrameAction(hit.source, { controllerId, action });
  };

  window.addEventListener('message', handleMessage);

  return () => {
    window.removeEventListener('message', handleMessage);
    pointerEvents?.abort();
    childHitmaps.clear();
  };
}
