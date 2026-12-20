import { isKeyAction, type KeyAction } from '../keybinds/key-actions';
import type { ActionTarget, PointerTarget } from './controller-contracts';

type FrameAction = { action: KeyAction; value: number } | { action: KeyAction; controllerId: string };

const MARKER = '__hareAction';

function isFrameAction(data: unknown): data is FrameAction {
  if (typeof data !== 'object' || data === null) return false;
  const d = data as Record<string, unknown>;
  if (d[MARKER] !== true || !isKeyAction(d.action)) return false;
  return 'controllerId' in d
    ? typeof d.controllerId === 'string'
    : typeof d.value === 'number' && Number.isFinite(d.value) && d.value >= 0;
}

export function postFrameAction(target: Window, message: FrameAction): void {
  target.postMessage({ [MARKER]: true, ...message }, '*');
}

export function dispatchAction(controllers: ActionTarget[], action: KeyAction, value: number): boolean {
  if (controllers.length > 0) {
    for (const controller of controllers) controller.perform(action, value);
    return true;
  }
  if (window.frames.length === 0) return false;
  for (let i = 0; i < window.frames.length; i++) postFrameAction(window.frames[i], { action, value });
  return true;
}

export function listenForParentActions(getControllers: () => PointerTarget[]): () => void {
  if (window.parent === window) return () => {};
  const handleMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent || !isFrameAction(event.data)) return;
    const message = event.data;
    if ('controllerId' in message) {
      getControllers()
        .find(controller => controller.id === message.controllerId)
        ?.press(message.action);
    } else {
      dispatchAction(getControllers(), message.action, message.value);
    }
  };
  window.addEventListener('message', handleMessage);
  return () => window.removeEventListener('message', handleMessage);
}
