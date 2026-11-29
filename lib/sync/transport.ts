import { type Browser, browser } from 'wxt/browser';
import type { Reply } from '../messages';
import { getFrameIds, sendToTab, withTimeout } from '../messaging';
import type { PlayerMessage } from './commands';
import type { MpvClient } from './mpv';
import { MPV_TAB_ID } from './types';

/** How sync reaches a player, whether it plays in a tab or in mpv. */
export interface SyncTransport {
  send<M extends PlayerMessage>(tabId: number, message: M, frameId?: number): Promise<Reply<M>>;
  frames(tabId: number): Promise<number[]>;
  title(tabId: number): Promise<string>;
}

export const tabTitle = (tab: Browser.tabs.Tab) => tab.title || 'Untitled';

export function createTransport(mpv: MpvClient): SyncTransport {
  return {
    send: (tabId, message, frameId) =>
      tabId === MPV_TAB_ID ? withTimeout(mpv.handle(message)) : sendToTab(tabId, message, frameId),
    frames: tabId => (tabId === MPV_TAB_ID ? Promise.resolve([0]) : getFrameIds(tabId)),
    title: async tabId => (tabId === MPV_TAB_ID ? mpv.title : tabTitle(await browser.tabs.get(tabId))),
  };
}
