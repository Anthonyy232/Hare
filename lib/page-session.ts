import { browser } from 'wxt/browser';
import type { ContentScriptContext } from '#imports';
import { describeStream, hasStream } from './export/stream';
import { logger } from './logger';
import type { VideoController } from './media/controller';
import { listenForChildPointers } from './media/cross-frame-pointer';
import { primaryMedia } from './media/detector';
import { MediaRegistry } from './media/registry';
import { listenForShortcuts } from './media/shortcuts';
import { getSiteHandler } from './media/site-handlers';
import type { Replies } from './messages';
import { messageListener, sendToBackground, withTimeout } from './messaging';
import { isBlacklisted } from './settings/blacklist';
import { DEFAULT_SETTINGS, type Settings } from './settings/schema';
import { loadSettings, watchSettings } from './settings/settings';
import { SyncEndpoint } from './sync/endpoint';

export async function startPageSession(ctx: ContentScriptContext): Promise<void> {
  const sync = new SyncEndpoint();
  let settings: Settings = DEFAULT_SETTINGS;
  let settingsVersion = 0;
  let page: Replies['GET_PAGE_CONTEXT'] | undefined;
  let inBackForwardCache = false;
  let cleanedUp = false;
  let running: { registry: MediaRegistry; stopInput: () => void } | null = null;

  const connectedControllers = (): VideoController[] => running?.registry.connectedControllers() ?? [];
  const findControllers = async (poll = false): Promise<VideoController[]> => {
    await running?.registry.rescan(poll);
    return connectedControllers();
  };

  const reconcile = (): void => {
    const shouldRun =
      page !== undefined &&
      settings.enabled &&
      !inBackForwardCache &&
      !cleanedUp &&
      !isBlacklisted(settings.blacklist, location.hostname, page.hostname || location.hostname);
    if (running && !shouldRun) {
      running.stopInput();
      sync.deactivate(true);
      running.registry.destroy();
      running = null;
    } else if (!running && shouldRun) {
      const registry = new MediaRegistry(settings, getSiteHandler(), sync.invalidateSource, page?.frame);
      const stops = [
        listenForShortcuts(registry.actions.dispatch, () => settings.keyBindings),
        listenForChildPointers(),
      ];
      running = {
        registry,
        stopInput: () => {
          for (const stop of stops) stop();
        },
      };
    } else {
      running?.registry.updateSettings(settings);
    }
  };

  const applySettings = (next: Settings): void => {
    settings = next;
    settingsVersion++;
    reconcile();
  };
  const unwatchSettings = watchSettings(applySettings);
  const readSettings = async (): Promise<void> => {
    const version = settingsVersion;
    const stored = await loadSettings().catch(error => {
      logger.warn('Failed to load settings:', error);
      return DEFAULT_SETTINGS;
    });
    if (version === settingsVersion) applySettings(stored);
  };

  const onMessage = messageListener(async message => {
    switch (message.type) {
      case 'QUERY_CHILD_MEDIA':
        running?.registry.actions.announce();
        return { success: running !== null };
      case 'FRAME_MEDIA':
        running?.registry.actions.updateChild(message.frameId, message.media);
        return { success: running !== null };
      case 'FRAME_SHORTCUT': {
        const actions = running?.registry.actions;
        if (actions?.dispatch(message.action, message.value)) return { success: true };
        return { success: false, media: actions?.frameMedia() ?? 'none' };
      }
      case 'GET_STATUS': {
        return { speeds: (await findControllers(message.poll)).map(controller => controller.speed) };
      }
      case 'SET_SPEED': {
        const targets = await findControllers(true);
        if (!targets.length) return null;
        let success = true;
        for (const controller of targets) {
          if (!controller.setSpeed(message.payload)) success = false;
        }
        return { success };
      }
      case 'GET_STREAM': {
        const media = primaryMedia((await findControllers(true)).filter(hasStream))?.media;
        return media ? describeStream(media) : null;
      }
      case 'SYNC_ACTIVATE':
        return sync.activate(findControllers);
      default:
        return sync.handle(message);
    }
  });

  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);
    reconcile();
    unwatchSettings();
    browser.runtime.onMessage.removeListener(onMessage);
  };
  const handlePageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) return cleanup();
    inBackForwardCache = true;
    reconcile();
  };
  const handlePageShow = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    inBackForwardCache = false;
    void readSettings();
  };

  ctx.onInvalidated(cleanup);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);

  const [, context] = await Promise.all([
    readSettings(),
    window.top === window
      ? undefined
      : withTimeout(sendToBackground({ type: 'GET_PAGE_CONTEXT' })).then(
          reply => ('error' in reply ? undefined : reply),
          () => undefined,
        ),
  ]);
  if (cleanedUp) return;
  page = context ?? { hostname: location.hostname };
  browser.runtime.onMessage.addListener(onMessage);
  reconcile();
}
