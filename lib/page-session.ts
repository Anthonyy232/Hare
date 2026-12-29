import { browser } from 'wxt/browser';
import type { ContentScriptContext } from '#imports';
import { describeStream, hasStream } from './export/stream';
import { logger } from './logger';
import type { VideoController } from './media/controller';
import { listenForChildPointers } from './media/cross-frame-pointer';
import { primaryMedia } from './media/detector';
import { listenForParentActions } from './media/frame-actions';
import { MediaRegistry } from './media/registry';
import { listenForShortcuts } from './media/shortcuts';
import { getSiteHandler } from './media/site-handlers';
import type { HareMessage, Reply } from './messages';
import { failureReply, sendToBackground, withTimeout } from './messaging';
import { isBlacklisted } from './settings/blacklist';
import { DEFAULT_SETTINGS, type Settings } from './settings/schema';
import { loadSettings, watchSettings } from './settings/settings';
import { SyncEndpoint } from './sync/endpoint';

export async function startPageSession(ctx: ContentScriptContext): Promise<void> {
  const sync = new SyncEndpoint();
  let settings: Settings = DEFAULT_SETTINGS;
  let settingsVersion = 0;
  let pageHostname: string | undefined;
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
      pageHostname !== undefined &&
      settings.enabled &&
      !inBackForwardCache &&
      !cleanedUp &&
      !isBlacklisted(settings.blacklist, location.hostname, pageHostname);
    if (running && !shouldRun) {
      running.stopInput();
      sync.deactivate(true);
      running.registry.destroy();
      running = null;
    } else if (!running && shouldRun) {
      const registry = new MediaRegistry(settings, getSiteHandler(), media => {
        if (sync.isFor(media)) sync.deactivate(true);
      });
      const stops = [
        listenForShortcuts(connectedControllers, () => settings.keyBindings),
        listenForChildPointers(),
        listenForParentActions(connectedControllers),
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

  const handleMessage = async (message: HareMessage): Promise<Reply<HareMessage>> => {
    switch (message.type) {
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
        return sync.handle(message) ?? { success: false, error: 'Unknown message type' };
    }
  };
  const messageListener = (message: HareMessage, _sender: unknown, sendResponse: (reply: unknown) => void): true => {
    void handleMessage(message).then(sendResponse, error => {
      logger.warn('Message error:', error, message);
      sendResponse(failureReply(error));
    });
    return true;
  };

  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);
    reconcile();
    unwatchSettings();
    browser.runtime.onMessage.removeListener(messageListener);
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

  const [, hostname] = await Promise.all([
    readSettings(),
    window.top === window
      ? location.hostname
      : withTimeout(sendToBackground({ type: 'GET_PAGE_CONTEXT' })).then(
          reply => (!('error' in reply) && reply.hostname) || location.hostname,
          () => location.hostname,
        ),
  ]);
  if (cleanedUp) return;
  pageHostname = hostname;
  browser.runtime.onMessage.addListener(messageListener);
  reconcile();
}
