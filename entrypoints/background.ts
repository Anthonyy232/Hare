import { browser } from 'wxt/browser';
import { findManifest, registerManifestListeners } from '../lib/export/manifest-store';
import { messageListener } from '../lib/messaging';
import { registerSyncListeners } from '../lib/sync/service';

export default defineBackground(() => {
  const sync = registerSyncListeners();
  registerManifestListeners();

  const onMessage = messageListener(async (message, sender) => {
    switch (message.type) {
      case 'GET_PAGE_CONTEXT':
        return { hostname: sender.tab?.url ? new URL(sender.tab.url).hostname : '' };
      case 'FIND_MANIFEST':
        return { url: await findManifest(message.payload.tabId, message.payload.manifests) };
      default:
        return sync.handle(message, sender);
    }
  });
  browser.runtime.onMessage.addListener(onMessage);
});
