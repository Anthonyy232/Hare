// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ACTIONS } from '../lib/keybinds/key-actions';
import { SPEED } from '../lib/speed';

const readme = readFileSync('README.md', 'utf8');
const site = readFileSync('site/index.html', 'utf8');

describe('docs', () => {
  const readmeShortcuts = [...readme.matchAll(/^\|\s*`(\w)`\s*\|\s*(.+?)\s*\|$/gm)].map(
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
});
