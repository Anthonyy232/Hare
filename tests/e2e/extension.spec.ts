import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { defaultKeyBindings } from '../../lib/keybinds/key-actions';
import {
  expect,
  failNextStorageSet,
  fixture,
  openUI,
  openVideo,
  pause,
  paused,
  play,
  rate,
  rpc,
  seek,
  sendToTab,
  setSettings,
  startSync,
  stopExtensionWorker,
  storedSettings,
  tabId,
  test,
  time,
} from './fixtures/extension';

test('keyboard speed, seeking boundaries, and reset', async ({ extension }) => {
  const page = await openVideo(extension.context);
  await page.keyboard.press('d');
  await expect.poll(() => rate(page)).toBeCloseTo(1.1);
  await page.keyboard.press('s');
  await expect.poll(() => rate(page)).toBeCloseTo(1);
  await seek(page, 5);
  await page.keyboard.press('z');
  await expect.poll(() => time(page)).toBe(0);
  await page.keyboard.press('x');
  await expect.poll(() => time(page)).toBe(10);
  await page.keyboard.press('d');
  await page.keyboard.press('r');
  await expect.poll(() => rate(page)).toBe(1);
});

test('shortcuts leave inputs, rich text, shadow inputs, and modified keys alone', async ({ extension }) => {
  const page = await openVideo(extension.context);
  await page.getByRole('textbox', { name: 'Comment' }).fill('');
  await page.keyboard.type('dsrxzv');
  await page.locator('[contenteditable] span').click();
  await page.keyboard.type('dsrxzv');
  await page.evaluate(() => {
    const root = document.querySelector('#shadow-host')!.shadowRoot!;
    root.innerHTML = '<input aria-label="Shadow comment">';
    root.querySelector('input')!.focus();
  });
  await page.keyboard.type('dsrxzv');
  await page.locator('h1').click();
  await page.keyboard.press('Shift+d');
  expect(await rate(page)).toBe(1);
  await expect(page.locator('.hare-speed')).toBeVisible();
});

for (const force of [false, true]) {
  test(`typing in a closed shadow input leaves speed alone with override ${force}`, async ({ extension }) => {
    await setSettings(extension.worker, {
      keyBindings: defaultKeyBindings().map(binding => ({ ...binding, force })),
    });
    const page = await openVideo(extension.context);
    const input = await page.evaluateHandle(() => {
      const host = document.body.appendChild(document.createElement('comment-editor'));
      const root = host.attachShadow({ mode: 'closed' });
      const input = root.appendChild(document.createElement('input'));
      input.focus();
      return input;
    });
    await page.keyboard.type('d');
    expect(await input.evaluate(field => field.value)).toBe('d');
    expect(await rate(page)).toBe(1);
    await input.evaluate(field => {
      const button = document.createElement('button');
      field.after(button);
      button.focus();
    });
    await page.keyboard.press('d');
    await expect.poll(() => rate(page)).toBeCloseTo(1.1);
  });
}

test('a player loses its controller while it plays a MediaStream', async ({ extension }) => {
  const page = await openVideo(extension.context);
  const video = page.locator('video');
  await video.evaluate((video: HTMLVideoElement) => {
    video.srcObject = document.createElement('canvas').captureStream();
  });
  await expect(page.locator('hare-controller')).toHaveCount(0);
  await video.evaluate((video: HTMLVideoElement) => {
    video.srcObject = null;
    video.src = '/media.wav?next';
  });
  await expect(page.locator('hare-controller')).toHaveCount(1);
  await page.keyboard.press('d');
  await expect.poll(() => rate(page)).toBeCloseTo(1.1);
});

test('discovers and cleans up media in pre-existing nested shadow trees', async ({ extension }) => {
  const page = await openVideo(extension.context, '?empty');
  await expect(async () =>
    expect(await sendToTab(extension.worker, page, { type: 'GET_STATUS' })).toEqual({ speeds: [] }),
  ).toPass();
  await page.evaluate(() => {
    const host = document.querySelector('#shadow-host')!.shadowRoot!.querySelector('#nested-host')!;
    host.attachShadow({ mode: 'open' }).innerHTML = '<div><video controls src="/media.wav"></video></div>';
    host.append(document.createElement('span'));
  });
  await expect(page.locator('hare-controller')).toHaveCount(1);
  await page.evaluate(() => document.querySelector('#shadow-host')!.remove());
  await expect(page.locator('hare-controller')).toHaveCount(0);
});

test('discovers and controls media inside a closed shadow root', async ({ extension }) => {
  const page = await openVideo(extension.context, '?empty');
  const root = await page.evaluateHandle(() => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<div><video controls src="/media.wav"></video></div>';
    document.body.append(host);
    return root;
  });
  await expect.poll(() => root.evaluate(root => !!root.querySelector('hare-controller'))).toBe(true);
  await page.locator('h1').click();
  await page.keyboard.press('d');
  await expect.poll(() => root.evaluate(root => root.querySelector('video')!.playbackRate)).toBeCloseTo(1.1);
});

test('audio changes and enable/disable apply live without duplicate controllers', async ({ extension }) => {
  const page = await openVideo(extension.context);
  await page.evaluate(() => {
    const container = document.createElement('div');
    container.innerHTML = '<audio controls src="/media.wav"></audio>';
    document.body.append(container);
  });
  await setSettings(extension.worker, { enableAudio: true });
  await expect(page.locator('hare-controller')).toHaveCount(2);
  await setSettings(extension.worker, { enableAudio: false });
  await expect(page.locator('hare-controller')).toHaveCount(1);
  for (let i = 0; i < 2; i++) {
    await setSettings(extension.worker, { enabled: false });
    await expect(page.locator('hare-controller')).toHaveCount(0);
    await setSettings(extension.worker, { enabled: true });
    await expect(page.locator('hare-controller')).toHaveCount(1);
  }
  await page.keyboard.press('d');
  await expect.poll(() => rate(page)).toBeCloseTo(1.1);
});

test('iframe media is controllable from the parent page and the popup', async ({ extension }) => {
  const page = await openVideo(extension.context, '?frame');
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('hare-controller')).toHaveCount(1);
  await page.locator('h1').click();
  await page.keyboard.press('d');
  await expect(frame.locator('.hare-speed')).toHaveText('1.10×');
  const popup = await openUI(extension, 'popup', page);
  await expect(popup.locator('.speed-display')).toContainText('1.10');
});

function shortcutReachesPage(page: Page, code = 'KeyD') {
  return page.evaluate(
    key => document.body.dispatchEvent(new KeyboardEvent('keydown', { code: key, bubbles: true, cancelable: true })),
    code,
  );
}

test('empty players leave seeking to a ready iframe or the page', async ({ extension }) => {
  await setSettings(extension.worker, {
    keyBindings: defaultKeyBindings().map(binding => ({ ...binding, force: true })),
  });
  const page = await openVideo(extension.context, '?frame');
  const video = page.frameLocator('iframe').locator('video');
  await expect.poll(() => shortcutReachesPage(page, 'KeyX')).toBe(false);
  await expect(video).toHaveJSProperty('currentTime', 10);

  await page.evaluate(() => document.body.prepend(document.createElement('video')));
  await expect(page.locator('hare-controller')).toHaveCount(1);
  await page.keyboard.press('z');
  await expect(video).toHaveJSProperty('currentTime', 0);

  await video.evaluate((element: HTMLVideoElement) => {
    element.replaceChildren();
    element.load();
  });
  await expect.poll(() => shortcutReachesPage(page, 'KeyX')).toBe(true);
  expect(await shortcutReachesPage(page)).toBe(false);
  await expect(page.locator('video')).toHaveJSProperty('playbackRate', 1.1);
});

test('an override follows hidden players through nested frames and navigation', async ({ extension }) => {
  await extension.context.addInitScript(() => {
    window.addEventListener('pagehide', event => event.stopImmediatePropagation(), true);
    window.addEventListener('message', event => event.stopImmediatePropagation(), true);
  });
  await setSettings(extension.worker, {
    startHidden: true,
    keyBindings: defaultKeyBindings().map(binding => ({ ...binding, force: true })),
  });
  const page = await openVideo(extension.context, '?frame');
  const frame = page.frameLocator('iframe');
  const changeFrame = (query: string) =>
    page.locator('iframe').evaluate((element: HTMLIFrameElement, search) => {
      const url = new URL(element.src);
      url.search = search;
      element.src = url.href;
    }, query);

  await expect(frame.locator('hare-controller')).toHaveCount(1);
  await expect.poll(() => shortcutReachesPage(page)).toBe(false);
  await expect(frame.locator('.hare-speed')).toHaveText('1.10×');
  await changeFrame('?empty');
  await expect(frame.locator('video')).toHaveCount(0);
  expect(await shortcutReachesPage(page)).toBe(true);

  await changeFrame('?frame');
  const nested = frame.frameLocator('iframe');
  await expect(nested.locator('hare-controller')).toHaveCount(1);
  await expect.poll(() => shortcutReachesPage(page)).toBe(false);
  await expect(nested.locator('.hare-speed')).toHaveText('1.10×');
  await frame.locator('iframe').evaluate(element => element.remove());
  await expect(frame.locator('iframe')).toHaveCount(0);
  expect(await shortcutReachesPage(page)).toBe(true);
});

test('an embedded player in a shadow root releases its override on navigation', async ({ extension }) => {
  await setSettings(extension.worker, {
    keyBindings: defaultKeyBindings().map(binding => ({ ...binding, force: true })),
  });
  const page = await openVideo(extension.context, '?frame&shadow');
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('hare-controller')).toHaveCount(1);
  await expect.poll(() => shortcutReachesPage(page)).toBe(false);
  await page.locator('iframe').evaluate((element: HTMLIFrameElement) => {
    element.src += '?empty';
  });
  await expect(frame.locator('video')).toHaveCount(0);
  expect(await shortcutReachesPage(page)).toBe(true);
});

async function watchFrameControls(page: Page) {
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('.hare-speed')).toBeVisible();
  await page.evaluate(() => {
    const iframe = document.querySelector('iframe')!;
    window.addEventListener('message', event => {
      if (event.source === iframe.contentWindow && event.data?.__hareHitmap) {
        const ids = event.data.buttons.map((button: { controllerId: string }) => button.controllerId);
        iframe.dataset.expanded = String(new Set(ids).size);
      }
    });
  });
  return frame;
}

test('iframe hitmaps keep focused and hovered players until each collapses', async ({ extension }) => {
  const page = await openVideo(extension.context, '?frame');
  const frame = await watchFrameControls(page);
  await frame.locator('#player').evaluate(player => {
    player.style.height = '140px';
    player.querySelector('video')!.height = 140;
    const second = document.createElement('div');
    second.style.position = 'relative';
    second.innerHTML = '<video width="640" height="140" src="/media.wav"></video>';
    player.after(second);
  });
  const speeds = frame.locator('.hare-speed');
  await speeds.first().focus();
  await speeds.nth(1).hover();
  const iframe = page.locator('iframe');
  await expect(iframe).toHaveAttribute('data-expanded', '2');
  await frame.locator('h1').hover();
  await expect(frame.locator('.hare-controls').nth(1)).toBeHidden();
  await expect(iframe).toHaveAttribute('data-expanded', '1');
  await frame.locator('input').focus();
  await expect(iframe).toHaveAttribute('data-expanded', '0');
});

test('forwards overlay clicks only to expanded controls in the current iframe window', async ({ extension }) => {
  const page = await openVideo(extension.context, '?frame');
  const frame = await watchFrameControls(page);
  const iframe = page.locator('iframe');
  const expand = async () => {
    await frame.locator('.hare-speed').focus();
    await expect(iframe).toHaveAttribute('data-expanded', '1');
  };
  await expand();
  const button = await frame.getByRole('button', { name: 'Increase speed', exact: true }).boundingBox();
  const overlay = await page.evaluateHandle(({ x, y, width, height }) => {
    const overlay = document.body.appendChild(document.createElement('button'));
    overlay.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
    document.addEventListener(
      'pointerdown',
      event => {
        if (event.target === overlay) overlay.textContent += 'press ';
      },
      true,
    );
    document.addEventListener(
      'click',
      event => {
        if (event.target !== overlay) return;
        event.stopImmediatePropagation();
        if (!event.defaultPrevented) overlay.textContent += 'click ';
      },
      true,
    );
    return overlay;
  }, button!);
  await overlay.click();
  await expect(frame.locator('.hare-speed')).toHaveText('1.10×');
  expect(await overlay.textContent()).toBe('');
  await frame.locator('input').focus();
  await expect(iframe).toHaveAttribute('data-expanded', '0');
  await overlay.click();
  expect(await overlay.textContent()).toBe('press click ');
  await expand();
  await overlay.click();
  await expect(frame.locator('.hare-speed')).toHaveText('1.20×');
  expect(await overlay.textContent()).toBe('press click ');
  const replaced = await iframe.evaluate((element: HTMLIFrameElement) => {
    const previous = element.contentWindow;
    element.remove();
    delete element.dataset.expanded;
    document.body.append(element);
    return !!element.contentWindow && previous !== element.contentWindow;
  });
  expect(replaced).toBe(true);
  await expect(frame.locator('.hare-speed')).toBeVisible();
  await expect(frame.locator('video')).toHaveJSProperty('playbackRate', 1);
  await overlay.click();
  expect(await overlay.textContent()).toBe('press click press click ');
  await expand();
  await overlay.click();
  await expect(frame.locator('video')).toHaveJSProperty('playbackRate', 1.1);
  expect(await overlay.textContent()).toBe('press click press click ');
});

test('retry in the popup discovers a silently attached player immediately', async ({ extension }) => {
  const page = await openVideo(extension.context, '?empty');
  const popup = await openUI(extension, 'popup', page);
  const retry = popup.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  await page.evaluate(() => {
    document.querySelector('h1')!.attachShadow({ mode: 'closed' }).append(document.createElement('video'));
  });
  await retry.click();
  await expect(popup.locator('.player-count')).toHaveText('1 player', { timeout: 3000 });
});

test('controller buttons expand on keyboard focus and hidden display can be restored', async ({ extension }) => {
  const page = await openVideo(extension.context);
  await page.locator('.hare-speed').focus();
  await expect(page.getByRole('button', { name: 'Increase speed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Hide controller', exact: true }).click();
  await expect(page.locator('.hare-speed')).toBeHidden();
  await page.keyboard.press('v');
  await expect(page.locator('.hare-speed')).toBeVisible();
});

const masterPlaylist =
  '#EXTM3U\n#EXTINF:-1,Video Test\n#EXTVLCOPT:http-referrer=http://127.0.0.1:41739/\nhttp://127.0.0.1:41739/master.m3u8\n';

async function openInPlayer(popup: Page): Promise<string> {
  // The downloads permission prompt can't be accepted in automation.
  await popup.evaluate(() => {
    const api = (globalThis as any).browser ?? (globalThis as any).chrome;
    api.permissions.request = async () => true;
    api.downloads = {
      onChanged: { addListener() {}, removeListener() {} },
      download: async ({ url }: { url: string }) => {
        (globalThis as any).playlist = await (await fetch(url)).text();
        return 7;
      },
      search: async () => [{ state: 'complete' }],
      open: async (id: number) => {
        (globalThis as any).opened = id;
      },
    };
  });
  await popup.getByRole('button', { name: 'Open in video player' }).click();
  await expect.poll(() => popup.evaluate(() => (globalThis as any).opened)).toBe(7);
  return popup.evaluate(() => (globalThis as any).playlist);
}

test('popup exports the embedded player position past an empty parent video', async ({ extension }) => {
  const page = await openVideo(extension.context, '?frame');
  await page.evaluate(() => document.body.append(document.createElement('video')));
  await expect(page.locator('hare-controller')).toHaveCount(1);
  const video = page.frameLocator('iframe').locator('video');
  await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.duration)).toBe(60);
  await video.evaluate((el: HTMLVideoElement) => {
    el.currentTime = 32;
  });
  const popup = await openUI(extension, 'popup', page);
  expect(await openInPlayer(popup)).toContain('#EXTVLCOPT:start-time=32\nhttp://localhost:41739/media.wav\n');
});

test('popup recovers when the downloads permission request fails', async ({ extension }) => {
  const page = await openVideo(extension.context);
  const popup = await openUI(extension, 'popup', page);
  await popup.evaluate(() => {
    (globalThis as any).chrome.permissions.request = async () => {
      throw new Error('Permission unavailable');
    };
  });
  const open = popup.getByRole('button', { name: 'Open in video player' });
  await open.click();
  await expect(popup.getByRole('alert')).toHaveText('Permission unavailable');
  await expect(open).toBeEnabled();
});

async function waitForPlaylists(popup: Page, page: Page) {
  const key = `manifests-${await tabId(popup, page)}`;
  await expect
    .poll(() =>
      popup.evaluate(async key => (await (globalThis as any).chrome.storage.session.get(key))[key]?.length, key),
    )
    .toBe(2);
  return key;
}

test('popup recovers a worker-loaded playlist after the extension worker restarts', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(`${fixture}?hls=worker`);
  await expect(page.locator('hare-controller')).toHaveCount(1);
  const popup = await openUI(extension, 'popup', page);
  await waitForPlaylists(popup, page);
  expect((await sendToTab(popup, page, { type: 'GET_STREAM' })).manifests).toEqual([]);
  await stopExtensionWorker(page, extension.worker);
  expect(await openInPlayer(popup)).toBe(masterPlaylist);
});

test('popup finds a playlist from the page without any recorded requests', async ({ extension }) => {
  const page = await extension.context.newPage();
  await page.goto(`${fixture}?hls`);
  await expect(page.locator('hare-controller')).toHaveCount(1);
  const popup = await openUI(extension, 'popup', page);
  const key = await waitForPlaylists(popup, page);
  await popup.evaluate(key => (globalThis as any).chrome.storage.session.remove(key), key);
  await stopExtensionWorker(page, extension.worker);
  expect(await openInPlayer(popup)).toBe(masterPlaylist);
});

test('popup commits complete decimal input and reflects actual media speed', async ({ extension }, testInfo) => {
  const page = await openVideo(extension.context);
  const popup = await openUI(extension, 'popup', page);
  const input = popup.getByRole('spinbutton', { name: 'Playback speed' });
  await expect(input).toHaveValue('1.00');
  await input.fill('1.75');
  expect(await rate(page)).toBe(1);
  await input.press('Enter');
  await expect.poll(() => rate(page)).toBe(1.75);
  await expect(input).toHaveValue('1.75');
  await input.fill('');
  await popup.locator('h1').click();
  expect(await rate(page)).toBe(1.75);
  await expect(input).toHaveValue('1.75');
  await input.fill('1.3');
  await input.press('Escape');
  await expect(input).toHaveValue('1.75');
  expect(await rate(page)).toBe(1.75);
  await popup.getByRole('button', { name: 'Reset speed to 1×' }).click();
  await expect.poll(() => rate(page)).toBe(1);
  await popup.locator('.popup').screenshot({ path: testInfo.outputPath('popup.png') });
  const results = await new AxeBuilder({ page: popup }).analyze();
  expect(results.violations).toEqual([]);
});

test('tabbing out of a custom speed commits it without activating the next button', async ({ extension }) => {
  const video = await openVideo(extension.context);
  const popup = await openUI(extension, 'popup', video);
  const input = popup.getByRole('spinbutton', { name: 'Playback speed' });
  await input.fill('1.75');
  await input.press('Tab');
  await expect.poll(() => rate(video)).toBe(1.75);
  await expect(popup.getByRole('button', { name: 'Increase speed' })).toBeFocused();
});

test('popup distinguishes empty and disabled states', async ({ extension }) => {
  const page = await openVideo(extension.context, '?empty');
  const popup = await openUI(extension, 'popup', page);
  await expect(popup.getByText('No media detected', { exact: true })).toBeVisible();
  await setSettings(extension.worker, { enabled: false });
  await expect(popup.getByText('Hare is turned off', { exact: true })).toBeVisible();
});

test('speed presets reflect actual rates and take precedence over an unfinished custom value', async ({
  extension,
}) => {
  const video = await openVideo(extension.context);
  const popup = await openUI(extension, 'popup', video);
  const preset = popup.getByRole('button', { name: 'Set speed to 1.5×', exact: true });
  await popup.getByRole('spinbutton', { name: 'Playback speed' }).fill('1.75');
  await preset.click();
  await expect.poll(() => rate(video)).toBe(1.5);
  await expect(preset).toHaveAttribute('aria-pressed', 'true');
  await expect(popup.getByRole('spinbutton', { name: 'Playback speed' })).toHaveValue('1.50');
  const slower = popup.getByRole('button', { name: 'Set speed to 0.75×', exact: true });
  await slower.focus();
  await slower.press('Space');
  await expect.poll(() => rate(video)).toBe(0.75);
  await popup.getByRole('button', { name: 'Set speed to 1×', exact: true }).click();
  await expect.poll(() => rate(video)).toBe(1);
  await video.locator('video').evaluate((v: HTMLVideoElement) => {
    v.playbackRate = 1.35;
  });
  await expect(popup.locator('.preset[aria-pressed="true"]')).toHaveCount(0);
  await video.evaluate(() => {
    const container = document.createElement('div');
    container.innerHTML = '<video width="320" height="180" src="/media.wav"></video>';
    document.body.append(container);
    document.querySelector('video')!.playbackRate = 1.5;
  });
  await expect(popup.getByText(/Media have different speeds/)).toBeVisible();
  await expect(popup.locator('.preset[aria-pressed="true"]')).toHaveCount(0);
  await preset.click();
  await expect
    .poll(() => video.locator('video').evaluateAll(videos => videos.map(v => (v as HTMLVideoElement).playbackRate)))
    .toEqual([1.5, 1.5]);
  await expect(preset).toHaveAttribute('aria-pressed', 'true');
});

test('submitting the displayed speed applies it to other players only on commit', async ({ extension }) => {
  const page = await openVideo(extension.context);
  await page.evaluate(() => {
    const second = document.createElement('video');
    second.playbackRate = 1.5;
    document.body.append(second);
  });
  const popup = await openUI(extension, 'popup', page);
  const input = popup.getByRole('spinbutton', { name: 'Playback speed' });
  await expect(popup.getByText(/Media have different speeds/)).toBeVisible();
  const secondRate = () =>
    page
      .locator('video')
      .last()
      .evaluate((v: HTMLVideoElement) => v.playbackRate);
  await input.focus();
  await input.blur();
  await expect(input).toHaveValue('1.00');
  expect(await secondRate()).toBe(1.5);
  await input.press('Enter');
  await expect.poll(secondRate).toBe(1);
  await expect(popup.getByText(/Media have different speeds/)).toHaveCount(0);
});

test('appearance preview follows drafts and shortcut controls fit narrow settings windows', async ({
  extension,
}, testInfo) => {
  const video = await openVideo(extension.context);
  const options = await openUI(extension, 'options');
  const opacity = options.getByRole('slider', { name: 'Controller opacity' });
  await opacity.fill('0.6');
  await options.getByRole('slider', { name: 'Button size' }).fill('20');
  const preview = options.locator('.preview-overlay .hare-controller');
  await expect(preview).toHaveCSS('opacity', '0.6');
  await expect(preview).toHaveCSS('font-size', '20px');
  await expect(video.locator('.hare-controller')).toHaveCSS('font-size', '14px');
  await options.getByRole('button', { name: 'Expanded', exact: true }).click();
  await expect(preview).toHaveCSS('opacity', '1');
  await expect(options.locator('.preview-overlay .hare-controls')).toBeVisible();
  await options.screenshot({ path: testInfo.outputPath('settings-desktop.png'), fullPage: true });
  await options.getByRole('button', { name: 'Save settings' }).click();
  await expect(video.locator('.hare-controller')).toHaveCSS('font-size', '20px');
  await options.setViewportSize({ width: 390, height: 844 });
  const override = options.getByRole('checkbox', { name: 'Override site shortcut for Reset speed', exact: true });
  await override.check();
  await expect
    .poll(() =>
      options.locator('.shortcut-row').evaluateAll(rows => rows.every(row => row.scrollWidth <= row.clientWidth)),
    )
    .toBe(true);
  await expect.poll(() => options.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await options.locator('.keybind-editor').screenshot({ path: testInfo.outputPath('shortcuts-mobile.png') });
  const results = await new AxeBuilder({ page: options }).analyze();
  expect(results.violations).toEqual([]);
  await options.setViewportSize({ width: 320, height: 720 });
  const shortcut = options.getByRole('button', { name: 'Change shortcut for Decrease speed', exact: true });
  await shortcut.click();
  await expect(shortcut).toHaveText('Press a key…');
  await expect
    .poll(() =>
      options.locator('.shortcut-row').evaluateAll(rows => rows.every(row => row.scrollWidth <= row.clientWidth)),
    )
    .toBe(true);
  await expect.poll(() => options.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shortcut.press('k');
  await expect(shortcut).toHaveText('K');
  await shortcut.click();
  await options.getByRole('spinbutton', { name: 'Speed step for Decrease speed' }).click();
  await expect(shortcut).toHaveAttribute('aria-pressed', 'false');
});

test('sync selection preserves a pair, permits swapping roles, and explains deselection', async ({
  extension,
}, testInfo) => {
  const a = await openVideo(extension.context, '?a');
  await openVideo(extension.context, '?b');
  await openVideo(extension.context, '?c');
  const popup = await openUI(extension, 'popup', a);
  await popup.getByRole('button', { name: 'Sync mode' }).click();
  const candidates = popup.locator('.candidate');
  await expect(candidates).toHaveCount(3);
  await candidates.nth(0).click();
  await candidates.nth(1).click();
  await expect(candidates.nth(2)).toBeDisabled();
  await expect(popup.getByText('Deselect a tab to choose a different pair.')).toBeVisible();
  await expect(candidates.nth(0).locator('.selection-marker')).toHaveText('A');
  await popup.getByRole('button', { name: 'Swap A / B' }).click();
  await expect(candidates.nth(0).locator('.selection-marker')).toHaveText('B');
  await expect(candidates.nth(1).locator('.selection-marker')).toHaveText('A');
  await candidates.nth(0).click();
  await expect(candidates.nth(2)).toBeEnabled();
  await candidates.nth(2).click();
  await expect.poll(() => popup.locator('.popup').evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
  await popup.locator('.popup').screenshot({ path: testInfo.outputPath('sync-setup.png') });
  const results = await new AxeBuilder({ page: popup }).analyze();
  expect(results.violations).toEqual([]);
  await popup.getByRole('button', { name: 'Start sync', exact: true }).click();
  await expect(popup.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
});

test('settings save follows value drafts and invalid patterns are explained', async ({ extension }) => {
  const page = await openUI(extension, 'options');
  const save = page.getByRole('button', { name: 'Save settings' });
  await expect(save).toBeDisabled();
  await page.getByRole('spinbutton', { name: 'Target speed for Reset speed' }).fill('1.5');
  await page.locator('h1').click();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Settings saved' })).toBeVisible();
  await page.locator('#blacklist').fill('/[/');
  await expect(page.getByText(/Line 1: enter a valid/)).toBeVisible();
  await expect(save).toBeDisabled();
  await page.locator('#blacklist').fill('https://example.com/watch');
  await save.click();
});

test('settings save failure keeps the draft editable and retry succeeds', async ({ extension }) => {
  const page = await openUI(extension, 'options');
  await page.locator('#blacklist').fill('example.com');
  await failNextStorageSet(page);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('alert')).toContainText('Storage temporarily unavailable');
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  const warning = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const dialog = await warning;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(page.locator('#blacklist')).toHaveValue('example.com');
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeEnabled();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('#blacklist')).toHaveValue('example.com');
});

test('popup restores an excluded site and its embedded media while preserving other settings', async ({
  extension,
}, testInfo) => {
  const video = await openVideo(extension.context, '?frame');
  const media = video.frameLocator('iframe').locator('hare-controller');
  await expect(media).toHaveCount(1);
  const popup = await openUI(extension, 'popup', video);
  await setSettings(extension.worker, { controllerOpacity: 0.7, blacklist: 'example.com\n127.0.0.1' });
  await expect(media).toHaveCount(0);
  await expect(popup.getByText('This site is excluded', { exact: true })).toBeVisible();
  await popup.locator('.popup').screenshot({ path: testInfo.outputPath('site-excluded.png') });
  expect((await new AxeBuilder({ page: popup }).analyze()).violations).toEqual([]);
  await popup.getByRole('button', { name: 'Use Hare on this site', exact: true }).click();
  await expect(media).toHaveCount(1);
  await expect(popup.locator('.speed-display')).toBeVisible();
  const stored = await storedSettings(extension.worker);
  expect(stored.blacklist.trim()).toBe('example.com');
  expect(stored.controllerOpacity).toBe(0.7);
});

test('popup preserves regex exclusions, recovers failed site saves, and can enable Hare', async ({ extension }) => {
  const video = await openVideo(extension.context);
  const popup = await openUI(extension, 'popup', video);
  await setSettings(extension.worker, { blacklist: '/^127\\./\n127.0.0.1' });
  await expect(popup.getByRole('button', { name: 'Edit site exclusions', exact: true })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Use Hare on this site', exact: true })).toHaveCount(0);
  await setSettings(extension.worker, { blacklist: '127.0.0.1' });
  await expect(video.locator('hare-controller')).toHaveCount(0);
  await failNextStorageSet(popup);
  await popup.getByRole('button', { name: 'Use Hare on this site', exact: true }).click();
  await expect(popup.getByRole('alert')).toContainText('Storage temporarily unavailable');
  await expect(video.locator('hare-controller')).toHaveCount(0);
  await popup.getByRole('button', { name: 'Use Hare on this site', exact: true }).click();
  await expect(video.locator('hare-controller')).toHaveCount(1);
  await setSettings(extension.worker, { enabled: false });
  await expect(popup.getByRole('button', { name: 'Enable Hare', exact: true })).toBeVisible();
  await popup.getByRole('button', { name: 'Enable Hare', exact: true }).click();
  await expect(video.locator('hare-controller')).toHaveCount(1);
});

test('popup follows navigation in its target tab before restoring a site', async ({ extension }) => {
  const video = await openVideo(extension.context);
  const popup = await openUI(extension, 'popup', video);
  await setSettings(extension.worker, { blacklist: '127.0.0.1\nlocalhost' });
  await expect(popup.getByText('127.0.0.1', { exact: true })).toBeVisible();
  await video.goto(fixture.replace('127.0.0.1', 'localhost'));
  await expect(popup.getByText('localhost', { exact: true })).toBeVisible();
  await popup.getByRole('button', { name: 'Use Hare on this site', exact: true }).click();
  const blacklist = async () => (await storedSettings(extension.worker)).blacklist.split('\n');
  await expect.poll(blacklist).not.toContain('localhost');
  expect(await blacklist()).toContain('127.0.0.1');
});

test('shortcut value drafts can be committed with Enter and cancelled with Escape', async ({ extension }) => {
  const options = await openUI(extension, 'options');
  const target = options.getByRole('spinbutton', { name: 'Target speed for Reset speed' });
  await target.fill('1.75');
  await target.press('Escape');
  await expect(target).toHaveValue('1');
  await expect(options.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  await target.fill('1.75');
  await target.press('Enter');
  await options.getByRole('button', { name: 'Save settings' }).click();
  await expect(options.getByText('Settings saved', { exact: true })).toBeVisible();
  await options.reload();
  await expect(target).toHaveValue('1.75');
});

test('controls follow a resized video inside a fixed player', async ({ extension }) => {
  const page = await openVideo(extension.context);
  const handle = page.locator('.hare-speed');
  await expect(page.locator('.hare-controller')).not.toHaveCSS('max-width', 'none');
  await page.locator('video').evaluate(video => {
    video.style.width = '320px';
    video.style.marginLeft = '320px';
  });
  const video = (await page.locator('video').boundingBox())!;
  await expect.poll(async () => (await handle.boundingBox())!.x).toBeGreaterThanOrEqual(video.x);
});

test('dragging stays under the pointer and inside scaled, bordered players', async ({ extension }) => {
  const page = await openVideo(extension.context);
  for (const scale of [0.75, 1.25]) {
    await page.locator('#player').evaluate((player, scale) => {
      (player as HTMLElement).style.cssText =
        `position:relative;width:640px;height:360px;padding:24px;border:7px solid gray;transform:scale(${scale});transform-origin:top left`;
    }, scale);
    const handle = page.locator('.hare-speed');
    await handle.focus();
    const start = (await handle.boundingBox())!;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 60, start.y + start.height / 2 + 40, { steps: 5 });
    const moved = (await handle.boundingBox())!;
    expect(moved.x - start.x).toBeCloseTo(60, 0);
    expect(moved.y - start.y).toBeCloseTo(40, 0);
    const video = (await page.locator('video').boundingBox())!;
    await page.mouse.move(video.x + video.width - 1, video.y + video.height - 1, { steps: 5 });
    const controller = (await page.locator('.hare-controller').boundingBox())!;
    expect(controller.x).toBeGreaterThanOrEqual(video.x);
    expect(controller.y).toBeGreaterThanOrEqual(video.y);
    expect(controller.x + controller.width).toBeLessThanOrEqual(video.x + video.width);
    expect(controller.y + controller.height).toBeLessThanOrEqual(video.y + video.height);
    await page.mouse.move(video.x + video.width + 30, video.y + video.height + 30);
    await page.mouse.up();
    await expect(page.locator('.hare-controller')).not.toHaveClass(/dragging/);
    const released = (await handle.boundingBox())!;
    await page.mouse.move(video.x, video.y);
    expect((await handle.boundingBox())!.x).toBeCloseTo(released.x, 0);
    expect((await handle.boundingBox())!.y).toBeCloseTo(released.y, 0);
    const end = (await handle.boundingBox())!;
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
    await page.mouse.down();
    await page.mouse.move(video.x, video.y, { steps: 5 });
    await page.mouse.up();
  }
});

test('dragging ends when pointer capture is lost and the controller can be removed mid-drag', async ({ extension }) => {
  const page = await openVideo(extension.context);
  const handle = page.locator('.hare-speed');
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(200, 200, { steps: 5 });
  await handle.evaluate((el: HTMLElement) => {
    el.addEventListener('pointermove', event => el.releasePointerCapture(event.pointerId), { once: true });
  });
  await page.mouse.move(220, 220);
  await page.mouse.move(240, 240);
  await expect(page.locator('.hare-controller')).not.toHaveClass(/dragging/);
  await page.mouse.up();

  await handle.hover();
  await page.mouse.down();
  await expect(page.locator('.hare-controller')).toHaveClass(/dragging/);
  await page.locator('video').evaluate(el => el.remove());
  await expect(page.locator('hare-controller')).toHaveCount(0);
  await page.mouse.up();
});

test('sync pairs two tabs, relays play/pause/rate/seek, and stops on close', async ({ extension }) => {
  const a = await openVideo(extension.context, '?a');
  const b = await openVideo(extension.context, '?b');
  await seek(a, 10);
  await seek(b, 15);
  const popup = await openUI(extension, 'popup', a);
  await startSync(popup, a, b);
  expect((await rpc(popup, 'GET_SYNC_STATUS')).bAheadOfASeconds).toBeCloseTo(5);
  await play(a);
  await expect.poll(() => paused(b)).toBe(false);
  await a.locator('video').evaluate((video: HTMLVideoElement) => {
    video.playbackRate = 1.5;
  });
  await expect.poll(() => rate(b)).toBeCloseTo(1.5);
  await a.keyboard.press('d');
  await expect.poll(() => rate(b)).toBeCloseTo(1.6);
  await pause(a);
  await expect.poll(() => paused(b)).toBe(true);
  await seek(a, 20);
  await expect.poll(() => time(b)).toBeCloseTo(25, 1);
  await b.close();
  await expect.poll(async () => (await rpc(popup, 'GET_SYNC_STATUS')).active).toBe(false);
});

test('replacing a sync session does not deactivate the newly paired agents', async ({ extension }) => {
  const a = await openVideo(extension.context, '?a');
  const b = await openVideo(extension.context, '?b');
  const c = await openVideo(extension.context, '?c');
  const popup = await openUI(extension, 'popup', a);
  await startSync(popup, a, b);
  await startSync(popup, a, c);
  await a.keyboard.press('d');
  await expect.poll(() => rate(c)).toBeCloseTo(1.1);
  expect(await rate(b)).toBe(1);
});

test('cached page lifecycle restores a single working controller', async ({ extension }) => {
  const page = await openVideo(extension.context);
  await page.goto(`${fixture}?empty`);
  await page.goBack({ waitUntil: 'commit' });
  await expect(page.locator('hare-controller')).toHaveCount(1);
  await page.keyboard.press('d');
  await expect.poll(() => rate(page)).toBeCloseTo(1.1);
});

test('a forwarded iframe button targets only its own media', async ({ extension }) => {
  const page = await openVideo(extension.context, '?frame');
  const frame = page.frames().find(frame => frame.url().startsWith('http://localhost:'))!;
  await expect(page.frameLocator('iframe').locator('hare-controller')).toHaveCount(1);
  await frame.evaluate(() => {
    const parent = document.createElement('div');
    parent.innerHTML = '<video width="320" height="180" src="/media.wav"></video>';
    document.body.append(parent);
  });
  const controllers = page.frameLocator('iframe').locator('hare-controller');
  await expect(controllers).toHaveCount(2);
  const controllerId = await controllers.nth(1).getAttribute('id');
  await page.evaluate(controllerId => {
    document
      .querySelector('iframe')!
      .contentWindow!.postMessage({ __hareAction: true, controllerId, action: 'faster', value: 0.25 }, '*');
  }, controllerId);
  await expect
    .poll(() =>
      frame
        .locator('video')
        .nth(1)
        .evaluate((v: HTMLVideoElement) => v.playbackRate),
    )
    .toBe(1.1);
  expect(
    await frame
      .locator('video')
      .first()
      .evaluate((v: HTMLVideoElement) => v.playbackRate),
  ).toBe(1);
});

test('controller stays visible in a fullscreen player and restores its mount', async ({ extension }, testInfo) => {
  const page = await openVideo(extension.context, '?visual');
  await page.locator('#player').evaluate(element => element.requestFullscreen());
  await expect(page.locator('#player > hare-controller')).toHaveCount(1);
  await page.locator('.hare-speed').focus();
  await expect(page.getByRole('button', { name: 'Increase speed', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Increase speed', exact: true }).click();
  await expect.poll(() => rate(page)).toBeCloseTo(1.1);
  await page.screenshot({ path: testInfo.outputPath('controller-fullscreen.png') });
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator('.hare-speed')).toBeVisible();
});

test('a failed refresh clears the unavailable sync pair', async ({ extension }) => {
  const a = await openVideo(extension.context, '?a');
  await openVideo(extension.context, '?b');
  const popup = await openUI(extension, 'popup', a);
  await popup.getByRole('button', { name: 'Sync mode' }).click();
  const candidates = popup.locator('.candidate');
  await candidates.nth(0).click();
  await candidates.nth(1).click();
  const start = popup.getByRole('button', { name: 'Start sync', exact: true });
  await expect(start).toBeEnabled();
  await popup.evaluate(() => {
    const runtime = (globalThis as any).chrome.runtime;
    const send = runtime.sendMessage.bind(runtime);
    runtime.sendMessage = (message: { type: string }) =>
      message.type === 'GET_SYNC_CANDIDATES' ? Promise.reject(new Error('offline')) : send(message);
  });
  await popup.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(popup.getByRole('alert')).toContainText('Could not find tabs');
  await expect(candidates).toHaveCount(0);
  await expect(start).toBeDisabled();
});

test('failed sync startup stays in setup with an actionable error', async ({ extension }) => {
  const a = await openVideo(extension.context, '?a');
  const b = await openVideo(extension.context, '?b');
  const popup = await openUI(extension, 'popup', a);
  await popup.getByRole('button', { name: 'Sync mode' }).click();
  await expect(popup.locator('.candidate')).toHaveCount(2);
  await popup.locator('.candidate').nth(0).click();
  await popup.locator('.candidate').nth(1).click();
  await b.close();
  await popup.getByRole('button', { name: 'Start sync', exact: true }).click();
  await expect(popup.getByRole('alert')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  expect((await rpc(popup, 'GET_SYNC_STATUS')).active).toBe(false);
});

test('replacing a paired media source ends the old sync session', async ({ extension }) => {
  const a = await openVideo(extension.context, '?a');
  const b = await openVideo(extension.context, '?b');
  const popup = await openUI(extension, 'popup', a);
  await startSync(popup, a, b);
  await a.locator('video').evaluate((video: HTMLVideoElement) => {
    video.src = '/media.wav?next';
  });
  await expect.poll(async () => (await rpc(popup, 'GET_SYNC_STATUS')).active).toBe(false);
});
