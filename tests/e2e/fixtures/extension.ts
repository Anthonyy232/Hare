import path from 'node:path';
import { type BrowserContext, test as base, chromium, expect, type Page, type Worker } from '@playwright/test';
import { SETTINGS_STORAGE_KEY, type Settings } from '../../../lib/settings/schema';

export { expect };
export const fixture = 'http://127.0.0.1:41739/video.html';
const extensionPath = path.resolve('.output/chrome-mv3');

async function launchExtension(profile: string) {
  return chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: process.env.HARE_HEADED !== '1',
    ignoreDefaultArgs: ['--disable-back-forward-cache'],
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
}

export const test = base.extend<{ extension: { context: BrowserContext; worker: Worker; id: string } }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this pattern.
  extension: async ({}, use, testInfo) => {
    const context = await launchExtension(testInfo.outputPath('profile'));
    try {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
      const id = new URL(worker.url()).hostname;
      // The worker is reported before its script has run; requests before then miss its listeners.
      await worker.evaluate(() => {});
      await use({ context, worker, id });
    } finally {
      await context.close();
    }
  },
});

export async function openVideo(context: BrowserContext, query = '') {
  const page = await context.newPage();
  await page.goto(fixture + query);
  if (!query.includes('empty') && !query.includes('frame')) {
    await expect(page.locator('hare-controller')).toHaveCount(1);
    await expect
      .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.readyState))
      .toBeGreaterThanOrEqual(2);
  }
  return page;
}
export async function openUI(extension: { context: BrowserContext; id: string }, filename: string, active?: Page) {
  const page = await extension.context.newPage();
  if (active) await active.bringToFront();
  await page.goto(`chrome-extension://${extension.id}/${filename}.html`);
  return page;
}
export async function stopExtensionWorker(page: Page, worker: Worker) {
  const cdp = await page.context().newCDPSession(page);
  let versionId = '';
  let stopped = false;
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) {
      if (version.scriptURL !== worker.url()) continue;
      if (version.runningStatus === 'running') versionId = version.versionId;
      if (version.runningStatus === 'stopped' && version.versionId === versionId) stopped = true;
    }
  });
  await cdp.send('ServiceWorker.enable');
  await expect.poll(() => versionId).toBeTruthy();
  stopped = false;
  await cdp.send('ServiceWorker.stopWorker', { versionId });
  // Chromium can retain the DevTools target while replacing its worker execution context.
  await expect.poll(() => stopped).toBe(true);
  await cdp.detach();
}
export async function rate(page: Page) {
  return page
    .locator('video')
    .first()
    .evaluate((video: HTMLVideoElement) => video.playbackRate);
}
export async function paused(page: Page) {
  return page
    .locator('video')
    .first()
    .evaluate((video: HTMLVideoElement) => video.paused);
}
export async function time(page: Page) {
  return page
    .locator('video')
    .first()
    .evaluate((video: HTMLVideoElement) => video.currentTime);
}
export async function seek(page: Page, seconds: number) {
  await page
    .locator('video')
    .first()
    .evaluate((video: HTMLVideoElement, seconds) => {
      video.currentTime = seconds;
    }, seconds);
}
export async function play(page: Page) {
  await page
    .locator('video')
    .first()
    .evaluate((video: HTMLVideoElement) => video.play());
}
export async function pause(page: Page) {
  await page
    .locator('video')
    .first()
    .evaluate((video: HTMLVideoElement) => video.pause());
}
export async function storedSettings(worker: Worker): Promise<Settings> {
  return worker.evaluate(
    async key => (await (globalThis as any).chrome.storage.sync.get(key))[key],
    SETTINGS_STORAGE_KEY,
  );
}
export async function setSettings(worker: Worker, patch: Partial<Settings>) {
  await worker.evaluate(
    async ({ key, patch }) => {
      const api = (globalThis as any).chrome;
      const stored = await api.storage.sync.get(key);
      await api.storage.sync.set({ [key]: { ...stored[key], ...patch } });
    },
    { key: SETTINGS_STORAGE_KEY, patch },
  );
}
export async function failNextStorageSet(page: Page) {
  await page.evaluate(() => {
    const api = (globalThis as any).chrome.storage.sync;
    const original = api.set.bind(api);
    api.set = () => {
      api.set = original;
      return Promise.reject(new Error('Storage temporarily unavailable'));
    };
  });
}
export async function rpc(page: Page, type: string, payload?: unknown): Promise<any> {
  return page.evaluate(({ type, payload }) => (globalThis as any).chrome.runtime.sendMessage({ type, payload }), {
    type,
    payload,
  });
}
export async function tabId(from: Pick<Worker, 'evaluate'>, target: Page): Promise<number> {
  return from.evaluate(async url => {
    const tabs = await (globalThis as any).chrome.tabs.query({});
    return tabs.find((tab: any) => tab.url === url).id;
  }, target.url());
}
export async function startSync(popup: Page, a: Page, b: Page) {
  expect(await rpc(popup, 'START_SYNC', { tabIdA: await tabId(popup, a), tabIdB: await tabId(popup, b) })).toEqual({
    success: true,
  });
}
export async function sendToTab(from: Pick<Worker, 'evaluate'>, target: Page, message: unknown): Promise<any> {
  return from.evaluate(
    ({ tab, message }) => (globalThis as any).chrome.tabs.sendMessage(tab, message, { frameId: 0 }),
    { tab: await tabId(from, target), message },
  );
}
