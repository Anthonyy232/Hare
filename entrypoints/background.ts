import { findManifest, watchManifests } from '../lib/export/manifest-store';
import { logger } from '../lib/logger';
import type { HareMessage, Reply } from '../lib/messages';
import { failureReply } from '../lib/messaging';
import { loadSettings, saveSettings } from '../lib/settings/settings';
import { startSyncService } from '../lib/sync/service';

export default defineBackground(() => {
  const sync = startSyncService();
  watchManifests();

  browser.runtime.onMessage.addListener((message: HareMessage, sender, sendResponse) => {
    const handle = async (): Promise<Reply<HareMessage>> => {
      switch (message.type) {
        case 'GET_PAGE_CONTEXT':
          return { hostname: sender.tab?.url ? new URL(sender.tab.url).hostname : '' };
        case 'FIND_MANIFEST':
          return { url: await findManifest(message.payload.tabId, message.payload.manifests) };
        default: {
          const reply = await sync.handle(message, sender);
          return reply === undefined ? { success: false, error: 'Unknown message type' } : reply;
        }
      }
    };
    void handle().then(sendResponse, error => {
      logger.error('Message error:', error, message);
      sendResponse(failureReply(error));
    });
    return true;
  });

  browser.runtime.onInstalled.addListener(details => {
    if (details.reason !== 'install') return;
    // Preserve settings already synced from another installation.
    loadSettings()
      .then(saveSettings)
      .catch(error => logger.error('Could not initialize settings; existing storage was preserved:', error));
  });
});
