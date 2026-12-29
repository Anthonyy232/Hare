import { isKeyAction, type KeyAction } from '../keybinds/key-actions';
import { logger } from '../logger';
import type { FrameContext, FrameMessage } from '../messages';
import { sendToBackground } from '../messaging';
import type { PointerTarget } from './controller-contracts';

type FrameAction = { action: KeyAction; controllerId: string };

const MARKER = '__hareAction';

function isFrameAction(data: unknown): data is FrameAction {
  if (typeof data !== 'object' || data === null) return false;
  const d = data as Record<string, unknown>;
  return d[MARKER] === true && isKeyAction(d.action) && typeof d.controllerId === 'string';
}

export function postFrameAction(target: Window, message: FrameAction): void {
  target.postMessage({ [MARKER]: true, ...message }, '*');
}

function relay(targets: number[], message: FrameMessage): void {
  void sendToBackground({ type: 'RELAY_FRAME', targets, message }).catch(error =>
    logger.debug('Could not relay a frame message:', error),
  );
}

export function connectFrameActions(getControllers: () => PointerTarget[], frame?: FrameContext) {
  const children = new Set<number>();
  let advertised = false;
  let queried = false;

  function report(available: boolean): void {
    if (!frame) return;
    advertised = available;
    relay([frame.parentFrameId], { type: 'FRAME_MEDIA', frameId: frame.frameId, available });
  }

  function refresh(added = false): void {
    if (!frame) return;
    const available = !document.hidden && (added || children.size > 0 || getControllers().length > 0);
    if (available !== advertised) report(available);
  }

  const onVisibilityChange = () => refresh();

  function announce(): void {
    if (advertised) report(true);
  }

  function updateChild(id: number, available: boolean): void {
    if (available) children.add(id);
    else children.delete(id);
    refresh();
  }

  function dispatch(action: KeyAction, value: number): boolean {
    const controllers = getControllers();
    if (controllers.length > 0) {
      for (const controller of controllers) controller.perform(action, value);
      return true;
    }
    if (!children.size) return false;
    relay([...children], { type: 'FRAME_SHORTCUT', action, value });
    return true;
  }

  function handleMessage({ source, data }: MessageEvent<unknown>): void {
    if (source !== window.parent || source === window) return;
    if (isFrameAction(data)) {
      getControllers()
        .find(controller => controller.id === data.controllerId)
        ?.press(data.action);
    }
  }

  function queryChildren(): void {
    if (queried) return;
    queried = true;
    void sendToBackground({ type: 'QUERY_CHILD_MEDIA' }).catch(error =>
      logger.debug('Could not find child media:', error),
    );
  }

  if (window.parent !== window) window.addEventListener('message', handleMessage);
  if (frame) document.addEventListener('visibilitychange', onVisibilityChange);

  function stop(): void {
    window.removeEventListener('message', handleMessage);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (advertised) report(false);
  }

  return { dispatch, refresh, queryChildren, announce, updateChild, stop };
}
