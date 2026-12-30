import { browser } from 'wxt/browser';
import { findManifest, registerManifestListeners } from '../lib/export/manifest-store';
import { messageListener, sendToTab } from '../lib/messaging';
import { registerSyncListeners } from '../lib/sync/service';

export default defineBackground(() => {
  const sync = registerSyncListeners();
  registerManifestListeners();

  const onMessage = messageListener(async (message, sender) => {
    switch (message.type) {
      case 'GET_PAGE_CONTEXT': {
        const tabId = sender.tab?.id;
        const frameId = sender.frameId;
        const hostname = sender.tab?.url ? new URL(sender.tab.url).hostname : '';
        if (tabId == null || !frameId) return { hostname };
        const parent = await browser.webNavigation.getFrame({ tabId, frameId }).catch(() => null);
        if (!parent || parent.parentFrameId < 0) return { hostname };
        return { hostname, frame: { frameId, parentFrameId: parent.parentFrameId } };
      }
      case 'QUERY_CHILD_MEDIA':
      case 'RELAY_FRAME': {
        const tabId = sender.tab?.id;
        if (tabId == null) return { success: false };
        const frameId = sender.frameId ?? 0;
        const targets =
          message.type === 'RELAY_FRAME'
            ? message.targets
            : ((await browser.webNavigation.getAllFrames({ tabId }))
                ?.filter(f => f.parentFrameId === frameId)
                .map(f => f.frameId) ?? []);
        const command = message.type === 'RELAY_FRAME' ? message.message : message;
        const handled = await Promise.all(
          targets.map(async id => {
            const reply = await sendToTab(tabId, command, id).catch(() => null);
            if (reply?.success) return true;
            if (command.type === 'FRAME_SHORTCUT') {
              const media = reply && 'media' in reply ? reply.media : 'none';
              await sendToTab(tabId, { type: 'FRAME_MEDIA', frameId: id, media }, frameId);
            }
            return false;
          }),
        );
        return { success: handled.some(Boolean) };
      }
      case 'FIND_MANIFEST':
        return { url: await findManifest(message.payload.tabId, message.payload.manifests) };
      default:
        return sync.handle(message, sender);
    }
  });
  browser.runtime.onMessage.addListener(onMessage);
});
