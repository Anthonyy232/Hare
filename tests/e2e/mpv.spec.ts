import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import { PLAYLIST_FILE_NAME } from '../../lib/export/player-export';
import {
  expect,
  fixture,
  openUI,
  openVideo,
  paused,
  play,
  rate,
  rpc,
  seek,
  tabId,
  test,
  time,
} from './fixtures/extension';

const mpvInstalled = spawnSync('mpv', ['--version']).status === 0;
const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\hare-e2e-mpv' : '/tmp/hare-e2e-mpv.sock';

async function mpvState(): Promise<{ time: number; paused: boolean; speed: number } | null> {
  try {
    const response = await fetch('http://127.0.0.1:42730/state', { headers: { 'X-Hare': '1' } });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function mpvCommand(...command: unknown[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe, () => socket.end(`${JSON.stringify({ command })}\n`, resolve));
    socket.on('error', reject);
  });
}

test.describe('mpv', () => {
  test.skip(!mpvInstalled, 'mpv is not installed');
  let player: ChildProcess;

  test.beforeEach(async () => {
    expect(await mpvState(), 'another mpv is already using the Hare port').toBeNull();
    player = spawn(
      'mpv',
      [
        '--no-config',
        '--script=public/hare.lua',
        '--vo=null',
        '--ao=null',
        '--pause',
        '--idle=yes',
        `--input-ipc-server=${pipe}`,
        'av://lavfi:testsrc=duration=600:rate=30',
      ],
      { stdio: 'ignore' },
    );
    await expect.poll(mpvState).not.toBeNull();
  });

  test.afterEach(() => {
    // On Windows 'mpv' is a console wrapper around mpv.exe, so end the whole tree.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(player.pid), '/t', '/f']);
    else player.kill();
  });

  test('opens original and numbered Hare playlists at the exported position', async () => {
    for (const [filename, start] of [
      [PLAYLIST_FILE_NAME, 12],
      [PLAYLIST_FILE_NAME.replace('.m3u', ' (1).m3u'), 24],
    ] as const) {
      const playlist = test.info().outputPath(filename);
      await writeFile(playlist, `#EXTM3U\n#EXTVLCOPT:start-time=${start}\n${new URL('/media.wav', fixture)}\n`);
      await mpvCommand('loadlist', playlist, 'replace');
      await expect.poll(async () => (await mpvState())?.time).toBeCloseTo(start, 1);
    }
  });

  test('syncs a tab with mpv both ways and ends when mpv changes files', async ({ extension }) => {
    test.setTimeout(60_000);
    const page = await openVideo(extension.context, '?a');
    await seek(page, 10);
    await mpvCommand('seek', 20, 'absolute+exact');
    await expect.poll(async () => (await mpvState())?.time).toBeCloseTo(20, 1);
    const popup = await openUI(extension, 'popup', page);
    expect(await rpc(popup, 'GET_SYNC_CANDIDATES')).toContainEqual(
      expect.objectContaining({ tabId: -1, domain: 'mpv' }),
    );
    expect(await rpc(popup, 'START_SYNC', { tabIdA: await tabId(popup, page), tabIdB: -1 })).toEqual({ success: true });
    expect((await rpc(popup, 'GET_SYNC_STATUS')).bAheadOfASeconds).toBeCloseTo(10, 1);
    await play(page);
    await expect.poll(async () => (await mpvState())?.paused).toBe(false);
    await expect
      .poll(
        async () => {
          const [tabTime, state] = await Promise.all([time(page), mpvState()]);
          return Math.abs(tabTime + 10 - state!.time);
        },
        { timeout: 15_000 },
      )
      .toBeLessThan(0.08);

    await mpvCommand('set', 'pause', 'yes');
    await expect.poll(() => paused(page)).toBe(true);
    await mpvCommand('seek', 50, 'absolute+exact');
    await expect.poll(() => time(page)).toBeCloseTo(40, 1);
    await mpvCommand('set', 'speed', '1.5');
    await expect.poll(() => rate(page)).toBe(1.5);
    await page.keyboard.press('d');
    await expect.poll(async () => (await mpvState())?.speed).toBeCloseTo(1.6);

    await mpvCommand('loadfile', 'av://lavfi:testsrc=duration=60:rate=30');
    await expect.poll(async () => (await rpc(popup, 'GET_SYNC_STATUS')).active).toBe(false);
  });

  test('setup guide downloads the script and mpv appears without a refresh', async ({ extension }) => {
    await mpvCommand('stop');
    const popup = await openUI(extension, 'popup');
    await extension.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await popup.getByRole('button', { name: 'Sync mode' }).click();
    await popup.getByText('Sync with mpv').click();
    const download = popup.waitForEvent('download');
    await popup.getByRole('link', { name: 'Download hare.lua' }).click();
    expect((await download).suggestedFilename()).toBe('hare.lua');
    await popup.getByRole('button', { name: 'Copy' }).click();
    expect(await popup.evaluate(() => navigator.clipboard.readText())).toMatch(/mpv[\\/]scripts$/);

    await mpvCommand('loadfile', 'av://lavfi:testsrc=duration=60:rate=30');
    await expect(popup.locator('.candidate', { hasText: 'mpv' })).toBeVisible();
    await expect(popup.getByText('Sync with mpv')).toHaveCount(0);
  });
});
