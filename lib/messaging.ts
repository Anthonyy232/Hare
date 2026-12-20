import { browser } from 'wxt/browser';
import type { FailureReply, HareMessage, Reply } from './messages';

export function failureReply(error: unknown): FailureReply {
  return { success: false, error: error instanceof Error ? error.message : String(error) };
}

export async function withTimeout<T>(request: Promise<T>, timeoutMs = 2500): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The tab did not respond. Reload it and try again.')), timeoutMs);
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
