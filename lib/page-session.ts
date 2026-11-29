import { browser } from 'wxt/browser';
import type { ContentScriptContext } from '#imports';
import { describeStream } from './export/stream';
import { listenForShortcuts } from './keybinds/shortcuts';
import { logger } from './logger';
import type { VideoController } from './media/controller';
import { bridgeCrossFramePointers } from './media/cross-frame-pointer';
import { primaryMedia } from './media/detector';
import { listenForParentActions } from './media/frame-actions';
import { MediaRegistry } from './media/registry';
import { getSiteHandler } from './media/site-handlers';
import type { HareMessage, Reply } from './messages';
import { failureReply, sendToBackground, withTimeout } from './messaging';
import { DEFAULT_SETTINGS, type Settings } from './settings/schema';
import { isBlacklisted, loadSettings, watchSettings } from './settings/settings';
import { SyncEndpoint } from './sync/endpoint';

/** Runs Hare in this frame while settings allow it, until the page unloads or the context is invalidated. */
export async function startPageSession(ctx: ContentScriptContext): Promise<void> {
  const sync = new SyncEndpoint();
  let settings: Settings = DEFAULT_SETTINGS;
  let settingsVersion = 0;
  // Unknown until boot has read the stored settings too.
  let pageHostname: string | undefined;
  let inBackForwardCache = false;
  let cleanedUp = false;
  let running: { registry: MediaRegistry; stopInput: () => void } | null = null;

  const connectedControllers = (): VideoController[] => running?.registry.connectedControllers() ?? [];
  const rescannedControllers = (): VideoController[] => {
    running?.registry.rescan();
    return connectedControllers();
  };

  const reconcile = (): void => {
    const shouldRun =
      pageHostname !== undefined &&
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

  const applySettings = (next: Settings): void => {
    settings = next;
    settingsVersion++;
    reconcile();
  };
  // A watched change beats a read that started before it.
  const unwatchSettings = watchSettings(applySettings);
  const readSettings = async (): Promise<void> => {
    const version = settingsVersion;
    const stored = await loadSettings().catch(error => {
      logger.warn('Failed to load settings:', error);
      return structuredClone(DEFAULT_SETTINGS);
    });
    if (version === settingsVersion) applySettings(stored);
  };

  const handleMessage = async (message: HareMessage): Promise<Reply<HareMessage>> => {
    switch (message.type) {
      case 'GET_STATUS':
        return { speeds: rescannedControllers().map(controller => controller.speed) };
      case 'SET_SPEED': {
        const targets = connectedControllers();
        for (const controller of targets) controller.setSpeed(message.payload);
        return { success: targets.length > 0 };
      }
      case 'GET_STREAM': {
        const media = primaryMedia(connectedControllers())?.media;
        return media ? describeStream(media) : null;
      }
      default:
        return sync.handle(message, rescannedControllers) ?? { success: false, error: 'Unknown message type' };
    }
  };
  const messageListener = (message: HareMessage, _sender: unknown, sendResponse: (reply: unknown) => void): true => {
    void handleMessage(message).then(sendResponse, error => {
      logger.error('Message error:', error, message);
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
    // Cleared first so a pagehide during the read puts the page back in the cache.
    inBackForwardCache = false;
    void readSettings();
  };

  ctx.onInvalidated(cleanup);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);

  // Embedded frames also honor the top page's exclusion. A tab without a URL has no hostname.
  const [, hostname] = await Promise.all([
    readSettings(),
    withTimeout(sendToBackground({ type: 'GET_PAGE_CONTEXT' })).then(
      reply => ('hostname' in reply && reply.hostname) || location.hostname,
      () => location.hostname,
    ),
  ]);
  if (cleanedUp) return;
  pageHostname = hostname;
  // Frames answer only once booted; the popup reads silence as "reload this tab".
  browser.runtime.onMessage.addListener(messageListener);
  reconcile();
}
