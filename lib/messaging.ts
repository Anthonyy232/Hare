import { type Browser, browser } from 'wxt/browser';
import { logger } from './logger';
import type { HareMessage, Reply } from './messages';

export function messageListener(
  handle: (message: HareMessage, sender: Browser.runtime.MessageSender) => Promise<Reply<HareMessage> | undefined>,
) {
  return (
    message: HareMessage,
    sender: Browser.runtime.MessageSender,
    sendResponse: (reply: Reply<HareMessage>) => void,
  ): true => {
    void handle(message, sender).then(
      reply => sendResponse(reply === undefined ? { success: false, error: 'Unknown message type' } : reply),
      (error: unknown) => {
        logger.warn('Message error:', error, message);
        sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return true;
  };
}

export async function withTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The tab did not respond. Reload it and try again.')), 2500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function sendToTab<M extends HareMessage>(tabId: number, message: M, frameId: number): Promise<Reply<M>> {
  return withTimeout(browser.tabs.sendMessage<M, Reply<M>>(tabId, message, { frameId }));
}

// After an extension update, sendMessage throws synchronously in old content scripts; async turns that into a rejection.
export async function sendToBackground<M extends HareMessage>(message: M): Promise<Reply<M>> {
  return browser.runtime.sendMessage(message);
}

export async function getFrameIds(tabId: number): Promise<number[]> {
  try {
    const frames = await withTimeout(browser.webNavigation.getAllFrames({ tabId }));
    return frames?.length ? frames.map(frame => frame.frameId) : [0];
  } catch {
    return [0];
  }
}

export async function askEveryFrame<M extends HareMessage>(
  tabId: number,
  message: M,
): Promise<NonNullable<Reply<M>>[]> {
  const replies = await Promise.all(
    (await getFrameIds(tabId)).map(frameId => sendToTab(tabId, message, frameId).catch(() => null)),
  );
  return replies.filter(reply => reply != null);
}
