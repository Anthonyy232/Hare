// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLAYLIST_FILE_NAME } from '../lib/export/player-export';
import { ACTIONS } from '../lib/keybinds/key-actions';
import { SPEED } from '../lib/speed';

const readme = readFileSync('README.md', 'utf8');
const site = readFileSync('site/index.html', 'utf8');

describe('docs', () => {
  const readmeShortcuts = [...readme.matchAll(/^\| `(\w)` \| (.+?) *\|$/gm)].map(
    ([, key, action]) => `${key} ${action}`,
  );
  const siteShortcuts = [...site.matchAll(/<li><kbd>(\w)<\/kbd> (.+?)<\/li>/g)].map(
    ([, key, action]) => `${key} ${action}`,
  );

  it('list every default shortcut, the same way in the readme and on the site', () => {
    const defaults = Object.values(ACTIONS).map(action => action.defaultKey.replace('Key', ''));
    expect(readmeShortcuts.map(row => row[0]).sort()).toEqual(defaults.sort());
    expect(siteShortcuts).toEqual(readmeShortcuts);
  });

  it('give the speed range the extension enforces', () => {
    const range = `${SPEED.MIN}× to ${SPEED.MAX}×`;
    expect(readme).toContain(range);
    expect(site).toContain(range);
  });

  it('keep building and contributing out of the readme', () => {
    expect(readme).not.toMatch(/\bnpm (ci|install|run)\b|^#+ *(build|contribut|develop)/im);
  });

  it('are only the readme, the agent notes, the security policy and the test notes', () => {
    const tracked = execFileSync('git', ['ls-files', '*.md', '*.mdc', '*.txt', ':!:*requirements.txt'], {
      encoding: 'utf8',
    });
    expect(tracked.trim().split('\n')).toEqual([
      '.github/pull_request_template.md',
      'AGENTS.md',
      'README.md',
      'SECURITY.md',
      'tests/native/README.md',
    ]);
  });
});

describe('hare.lua', () => {
  const script = readFileSync('public/hare.lua', 'utf8');

  it('recognizes the playlist the extension saves, also when the browser numbers a repeat download', () => {
    const [, luaPattern] = script.match(/playlist:match\('(.+?)'\)/) ?? [];
    const pattern = new RegExp(luaPattern.replaceAll('%.', '\\.'));
    expect(PLAYLIST_FILE_NAME).toMatch(pattern);
    expect(`/downloads/${PLAYLIST_FILE_NAME.replace('.m3u', ' (1).m3u')}`).toMatch(pattern);
  });
});
