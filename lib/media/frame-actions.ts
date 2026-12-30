import { isKeyAction, type KeyAction } from '../keybinds/key-actions';
import { logger } from '../logger';
import type { FrameContext, FrameMedia, FrameMessage } from '../messages';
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
  const children = new Map<number, FrameMedia>();
  let advertised: FrameMedia = 'none';
  let queried = false;

  function report(media: FrameMedia): void {
    if (!frame) return;
    advertised = media;
    relay([frame.parentFrameId], { type: 'FRAME_MEDIA', frameId: frame.frameId, media });
  }

  function frameMedia(): FrameMedia {
    if (document.hidden) return 'none';
    const controllers = getControllers();
    if (controllers.some(controller => controller.canSeek) || [...children.values()].includes('seekable')) {
      return 'seekable';
    }
    return controllers.length || children.size ? 'controls' : 'none';
  }

  function refresh(): void {
    if (!frame) return;
    const media = frameMedia();
    if (media !== advertised) report(media);
  }

  function announce(): void {
    if (advertised !== 'none') report(advertised);
  }

  function updateChild(id: number, media: FrameMedia): void {
    if (media === 'none') children.delete(id);
    else children.set(id, media);
    refresh();
  }

  function dispatch(action: KeyAction, value: number): boolean {
    const seeking = action === 'advance' || action === 'rewind';
    let handled = false;
    for (const controller of getControllers()) {
      if (seeking && !controller.canSeek) continue;
      controller.perform(action, value);
      handled = true;
    }
    if (handled) return true;
    const targets = [];
    for (const [id, media] of children) {
      if (!seeking || media === 'seekable') targets.push(id);
    }
    if (!targets.length) return false;
    relay(targets, { type: 'FRAME_SHORTCUT', action, value });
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
  if (frame) document.addEventListener('visibilitychange', refresh);

  function stop(): void {
    window.removeEventListener('message', handleMessage);
    document.removeEventListener('visibilitychange', refresh);
    if (advertised !== 'none') report('none');
  }

  return { dispatch, frameMedia, refresh, queryChildren, announce, updateChild, stop };
}
