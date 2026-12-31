import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const media = readFileSync('tests/e2e/fixtures/motion.webm');
const playlist = `#EXTM3U\n#EXT-X-TARGETDURATION:4\n${'#EXTINF:4,\nsegment.ts\n'.repeat(1000)}`;
const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlive.m3u8\n';
let bytes = 0;
const server = createServer((req, res) => {
  if (req.url === '/video.webm') return res.writeHead(200, { 'Content-Type': 'video/webm' }).end(media);
  if (req.url === '/frames') {
    return res
      .writeHead(200, { 'Content-Type': 'text/html' })
      .end('<iframe src="/player"></iframe><iframe src="/empty"></iframe>'.repeat(5));
  }
  if (req.url === '/player' || req.url === '/empty') {
    return res
      .writeHead(200, { 'Content-Type': 'text/html' })
      .end(req.url === '/player' ? '<video controls></video>' : '<p>Text</p>');
  }
  if (req.url.includes('.m3u8')) {
    const body = req.url === '/master.m3u8' ? master : playlist;
    const range = /^bytes=0-(\d+)$/.exec(req.headers.range ?? '');
    const length = range ? Math.min(body.length, Number(range[1]) + 1) : body.length;
    if (range) res.writeHead(206, { 'Content-Range': `bytes 0-${length - 1}/${body.length}` });
    bytes += length;
    return res.end(body.slice(0, length));
  }
  const rows = Number(req.url.slice(1)) || 0;
  res
    .writeHead(200, { 'Content-Type': 'text/html' })
    .end(
      '<video controls muted loop autoplay src="/video.webm"></video>' +
        '<article><a><span>Clip</span></a><p>Description</p></article>'.repeat(rows),
    );
});
const extension = resolve(process.argv[2] ?? '.output/chrome-mv3');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(() => {
    globalThis.storageCalls = {};
    for (const area of ['local', 'session']) {
      const storage = chrome.storage[area];
      for (const name of ['get', 'set', 'remove']) {
        const call = storage[name].bind(storage);
        const key = `${area}.${name}`;
        globalThis.storageCalls[key] = 0;
        storage[name] = (...args) => {
          globalThis.storageCalls[key]++;
          return call(...args);
        };
      }
    }
  });
  const storageCalls = () => worker.evaluate(() => globalThis.storageCalls);
  const page = await context.newPage();
  const report = { browser: await page.evaluate(() => navigator.userAgent), pages: [], exports: [] };
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  const metrics = async () =>
    Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  for (const rows of [0, 500, 5000]) {
    await page.goto(`${origin}/${rows}`);
    await page.waitForSelector('hare-controller', { state: 'attached' });
    await page.waitForFunction(() => document.querySelector('video').currentTime > 0);
    const poll = (count, full = false) =>
      worker.evaluate(
        async ({ url, count, full }) => {
          const [tab] = await chrome.tabs.query({ url });
          const times = [];
          for (let i = 0; i < count; i++) {
            const start = performance.now();
            const reply = await chrome.tabs.sendMessage(tab.id, { type: 'GET_STATUS', poll: !full }, { frameId: 0 });
            times.push(performance.now() - start);
            if (reply.speeds.length !== 1) throw Error('Missing player');
          }
          return times.sort((a, b) => a - b)[Math.floor(count / 2)];
        },
        { url: page.url(), count, full },
      );
    const fullMs = await poll(7, true);
    await poll(3);
    await session.send('HeapProfiler.collectGarbage');
    const before = await metrics();
    const medianMs = await poll(25);
    const after = await metrics();
    await session.send('HeapProfiler.collectGarbage');
    const retained = await metrics();
    report.pages.push({
      rows,
      fullMs,
      medianMs,
      taskMs: 1000 * (after.TaskDuration - before.TaskDuration),
      heapAfterGc: retained.JSHeapUsedSize,
      heapDelta: after.JSHeapUsedSize - before.JSHeapUsedSize,
    });
  }
  async function measurePopup(players, polling) {
    const popup = await context.newPage();
    await page.bringToFront();
    await popup.addInitScript(() => {
      const send = chrome.tabs.sendMessage.bind(chrome.tabs);
      globalThis.samples = [];
      globalThis.commands = 0;
      const get = chrome.storage.sync.get.bind(chrome.storage.sync);
      globalThis.settingsReads = 0;
      chrome.storage.sync.get = (...args) => {
        globalThis.settingsReads++;
        return get(...args);
      };
      chrome.tabs.sendMessage = async (...args) => {
        const start = performance.now();
        const result = await send(...args);
        if (args[1].type === 'GET_STATUS') globalThis.samples.push(performance.now() - start);
        if (args[1].type === 'SET_SPEED') globalThis.commands++;
        return result;
      };
    });
    await popup.goto(new URL('/popup.html', worker.url()).href);
    await popup.waitForFunction(
      count => parseInt(document.querySelector('.player-count')?.textContent, 10) === count,
      players,
    );
    if (polling && !process.env.HARE_QUICK) await popup.waitForFunction(() => globalThis.samples.length >= 12);
    const popupMs = await popup.evaluate(() => globalThis.samples);
    const actions = await popup.evaluate(async () => {
      globalThis.samples = [];
      const controls = document.querySelector('.speed-control-root');
      const presets = controls.querySelectorAll('.preset');
      const latencies = [];
      for (let i = 0; i < 10; i++) {
        const button = presets[i % 2 ? 1 : 3];
        const start = performance.now();
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Speed change timed out')), 5000);
          const observer = new MutationObserver(() => {
            if (button.disabled || button.closest('[aria-disabled="true"]')) return;
            if (button.getAttribute('aria-pressed') !== 'true') return;
            clearTimeout(timeout);
            observer.disconnect();
            resolve();
          });
          observer.observe(controls, { subtree: true, attributeFilter: ['disabled', 'aria-disabled', 'aria-pressed'] });
          button.click();
        });
        latencies.push(performance.now() - start);
      }
      return {
        presetMs: latencies.sort((a, b) => a - b)[5],
        settingsReads: globalThis.settingsReads,
        statusRequests: globalThis.samples.length,
        speedRequests: globalThis.commands,
      };
    });
    await popup.close();
    return { popupMs, totalStatusMs: popupMs.reduce((sum, ms) => sum + ms, 0), ...actions };
  }
  report.popup = await measurePopup(1, true);
  assert.equal(await page.evaluate(() => document.querySelector('video').playbackRate), 1);
  const start = await metrics();
  await page.evaluate(() => {
    const list = document.createElement('section');
    document.body.append(list);
    for (let i = 0; i < 1000; i++) {
      const row = document.createElement('article');
      list.append(row);
      row.innerHTML = '<a><span>Clip</span></a><p>Description</p>';
    }
    list.append(document.createElement('video'));
  });
  await page.waitForFunction(() => document.querySelectorAll('hare-controller').length === 2);
  report.appendTaskMs = 1000 * ((await metrics()).TaskDuration - start.TaskDuration);
  report.navigationStorage = await storageCalls();
  await page.evaluate(async () => {
    for (let i = 0; i < 100; i++) await (await fetch(`/live.m3u8?_HLS_msn=${i}`)).text();
  });
  const ui = await context.newPage();
  await ui.goto(new URL('/options.html', worker.url()).href);
  const tabId = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, page.url());
  async function exportPlaylist(name) {
    bytes = 0;
    const result = await ui.evaluate(
      tabId => chrome.runtime.sendMessage({ type: 'FIND_MANIFEST', payload: { tabId, manifests: [] } }),
      tabId,
    );
    assert.equal(result.url, `${origin}/${name}.m3u8`);
    report.exports.push({
      playlist: name,
      storage: await storageCalls(),
      probeBytes: bytes,
      sessionBytes: await worker.evaluate(id => chrome.storage.session.getBytesInUse(`manifests-${id}`), tabId),
      localBytes: await worker.evaluate(id => chrome.storage.local.getBytesInUse(`manifests-${id}`), tabId),
    });
  }
  await exportPlaylist('live');
  await page.evaluate(async () => {
    await (await fetch('/master.m3u8')).text();
    for (let i = 0; i < 100; i++) {
      const track = i % 2 ? 'audio' : 'video';
      await (await fetch(`/${track}.m3u8?_HLS_msn=${i}`)).text();
    }
  });
  await exportPlaylist('master');
  await ui.close();
  await page.goto(`${origin}/0`);
  await page.waitForSelector('hare-controller', { state: 'attached' });
  await page.evaluate(() => document.querySelector('video').pause());
  await session.send('HeapProfiler.collectGarbage');
  const single = await metrics();
  const feedSize = 60;
  await page.evaluate(count => {
    const feed = document.createElement('main');
    feed.innerHTML = '<div><video width="320" height="180"></video></div>'.repeat(count);
    document.body.append(feed);
  }, feedSize);
  await page.waitForFunction(count => document.querySelectorAll('hare-controller').length === count + 1, feedSize);
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  const mounted = await metrics();
  await session.send('HeapProfiler.collectGarbage');
  const feed = await metrics();
  await page.evaluate(() => {
    for (const badge of document.querySelectorAll('main hare-controller')) {
      badge.shadowRoot.querySelector('.hare-speed').focus({ preventScroll: true });
    }
  });
  await session.send('HeapProfiler.collectGarbage');
  const expanded = await metrics();
  await page.evaluate(() => document.querySelector('main').remove());
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)));
  await session.send('HeapProfiler.collectGarbage');
  const removed = await metrics();
  report.feed = {
    mountTaskMs: 1000 * (mounted.TaskDuration - single.TaskDuration),
    layouts: mounted.LayoutCount - single.LayoutCount,
    styleRecalculations: mounted.RecalcStyleCount - single.RecalcStyleCount,
    listeners: feed.JSEventListeners - single.JSEventListeners,
    nodes: feed.Nodes - single.Nodes,
    heap: feed.JSHeapUsedSize - single.JSHeapUsedSize,
    expandedListeners: expanded.JSEventListeners - single.JSEventListeners,
    expandedHeap: expanded.JSHeapUsedSize - single.JSHeapUsedSize,
    remainingListeners: removed.JSEventListeners - single.JSEventListeners,
    remainingNodes: removed.Nodes - single.Nodes,
  };
  const peer = await context.newPage();
  await peer.goto(`${origin}/1`);
  await peer.waitForSelector('hare-controller', { state: 'attached' });
  await peer.waitForFunction(() => document.querySelector('video').currentTime > 0);
  await peer.evaluate(() => document.querySelector('video').pause());
  const peerId = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, peer.url());
  const options = await context.newPage();
  await options.goto(new URL('/options.html', worker.url()).href);
  const started = await options.evaluate(payload => chrome.runtime.sendMessage({ type: 'START_SYNC', payload }), {
    tabIdA: tabId,
    tabIdB: peerId,
  });
  assert.equal(started.success, true);
  const paired = await storageCalls();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press(i % 2 ? 'r' : 'd');
    await peer.waitForFunction(speed => document.querySelector('video').playbackRate === speed, i % 2 ? 1 : 1.1);
  }
  report.syncWrites = (await storageCalls())['session.set'] - paired['session.set'];
  await options.evaluate(() => chrome.runtime.sendMessage({ type: 'STOP_SYNC' }));
  await options.close();
  await peer.close();
  await page.goto(`${origin}/frames`);
  await page.waitForFunction(
    () =>
      document.querySelectorAll('iframe').length === 10 &&
      [...document.querySelectorAll('iframe')].filter(frame => frame.contentDocument.querySelector('hare-controller'))
        .length === 5,
  );
  report.frames = await measurePopup(5, false);
  assert.deepEqual(
    await page.evaluate(() =>
      [...document.querySelectorAll('iframe')].flatMap(frame =>
        [...frame.contentDocument.querySelectorAll('video')].map(video => video.playbackRate),
      ),
    ),
    [1, 1, 1, 1, 1],
  );
  console.log(JSON.stringify(report, null, 2));
  if (!process.argv[2]) {
    assert.ok(report.popup.statusRequests < 2 * report.popup.speedRequests, 'Extra status request per preset');
    assert.equal(report.popup.settingsReads, 1);
    assert.ok(report.feed.layouts < feedSize, 'Forced layout per player');
    assert.ok(report.feed.listeners <= 8 * feedSize, 'Resting controllers attached too many listeners');
    assert.equal(report.exports[0].probeBytes, 0);
    const multiple = report.exports[1];
    assert.ok(multiple.probeBytes <= 512);
    assert.ok(multiple.sessionBytes > 0);
    assert.equal(multiple.localBytes, 0);
    assert.ok(multiple.storage['session.get'] <= 1);
    assert.ok(multiple.storage['session.set'] <= 4);
    assert.equal(multiple.storage['local.get'], 0);
    assert.equal(multiple.storage['local.set'], 0);
    assert.equal(multiple.storage['local.remove'], 0);
    assert.equal(report.syncWrites, 0);
  }
} finally {
  await context.close();
  server.close();
}
