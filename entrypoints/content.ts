import { HARE_MATCHES } from '../lib/hostname';
import { startPageSession } from '../lib/media/page-session';

export default defineContentScript({
  matches: HARE_MATCHES,
  allFrames: true,
  matchAboutBlank: true,
  runAt: 'document_idle',
  main: startPageSession,
});
