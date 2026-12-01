import { expect, it } from 'vitest';
import { withoutReloadParams } from './manifest-url';

it.each([
  ['?_HLS_msn=1', ''],
  ['?_HLS_msn=1&_HLS_part=2&_HLS_skip=YES#t', '#t'],
  ['?_HLS_msn=1&sig=a~b%20(c)', '?sig=a~b%20(c)'],
  ['?sig=a+b&_HLS_msn=1&_HLS_part=2', '?sig=a+b'],
  ['?a=1&_HLS_msn=1&b=2&_HLS_part=2&c=3', '?a=1&b=2&c=3'],
  // Other _HLS_ parameters identify the session or ad.
  ['?_HLS_primary_id=1&x_HLS_msn=1&', '?_HLS_primary_id=1&x_HLS_msn=1&'],
])('reduces %s to what identifies the playlist', (query, expected) => {
  expect(withoutReloadParams(`https://media.test/live.m3u8${query}`)).toBe(`https://media.test/live.m3u8${expected}`);
});
