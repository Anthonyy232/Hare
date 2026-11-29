import { browser } from 'wxt/browser';
import type { ContentScriptContext } from '#imports';
import { describeStream } from '../export/stream';
import { logger } from '../logger';
import type { HareMessage, Reply } from '../messages';
import { failureReply, sendToBackground, withTimeout } from '../messaging';
import { DEFAULT_SETTINGS, type Settings } from '../settings/schema';
import { isBlacklisted, loadSettings, watchSettings } from '../settings/settings';
import { SyncEndpoint } from '../sync/endpoint';
import type { VideoController } from './controller';
import { bridgeCrossFramePointers } from './cross-frame-pointer';
import { primaryMedia } from './detector';
import { listenForParentActions } from './frame-actions';
import { listenForShortcuts } from './keybinds';
import { MediaRegistry } from './registry';
import { getSiteHandler } from './site-handlers';

/** Runs Hare in this frame while settings allow it, until the page unloads or the context is invalidated. */
export async function startPageSession(ctx: ContentScriptContext): Promise<void> {
  const sync = new SyncEndpoint();
  const readSettings = (): Promise<Settings> =>
    loadSettings().catch(error => {
      logger.warn('Failed to load settings:', error);
      return structuredClone(DEFAULT_SETTINGS);
    });

  let settings = await readSettings();
  // Embedded frames also honor the top page's exclusion. A tab without a URL has no hostname.
  const pageHostname = await withTimeout(sendToBackground({ type: 'GET_PAGE_CONTEXT' })).then(
    reply => ('hostname' in reply && reply.hostname) || location.hostname,
    () => location.hostname,
  );

  let inBackForwardCache = false;
  let cleanedUp = false;
  let running: { registry: MediaRegistry; stopInput: () => void } | null = null;

  const connectedControllers = (): VideoController[] => running?.registry.connectedControllers() ?? [];

  const reconcile = (): void => {
    const shouldRun =
      settings.enabled &&
      !inBackForwardCache &&
      !cleanedUp &&
      !isBlacklisted(settings.blacklist, location.hostname) &&
      !isBlacklisted(settings.blacklist, pageHostname);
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
        bridgeCrossFramePointers(connectedControllers),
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

  const unwatchSettings = watchSettings(newSettings => {
    settings = newSettings;
    reconcile();
  });

  const handleMessage = async (message: HareMessage): Promise<Reply<HareMessage>> => {
    switch (message.type) {
      case 'GET_STATUS':
        running?.registry.rescan();
        return { speeds: connectedControllers().map(controller => controller.speed) };
      case 'SET_SPEED': {
        const targets = connectedControllers();
        for (const controller of targets) controller.setSpeed(message.payload);
        return { success: targets.length > 0 };
      }
      case 'GET_STREAM': {
        const media = primaryMedia(connectedControllers())?.media;
        return media ? describeStream(media) : null;
      }
      default: {
        const findControllers = () => {
          running?.registry.rescan();
          return connectedControllers();
        };
        return sync.handle(message, findControllers) ?? { success: false, error: 'Unknown message type' };
      }
    }
  };

  const messageListener = (message: HareMessage, _sender: unknown, sendResponse: (reply: unknown) => void): true => {
    void handleMessage(message).then(sendResponse, error => {
      logger.error('Message error:', error, message);
      sendResponse(failureReply(error));
    });
    return true;
  };
  browser.runtime.onMessage.addListener(messageListener);

  reconcile();

  const cleanup = () => {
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
    if (!event.persisted || cleanedUp) return;
    // Cleared first so a pagehide during the read puts the page back in the cache.
    inBackForwardCache = false;
    void readSettings().then(stored => {
      settings = stored;
      reconcile();
    });
  };
  ctx.onInvalidated(cleanup);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);
}
