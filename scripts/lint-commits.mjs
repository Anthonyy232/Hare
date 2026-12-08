// Usage: node scripts/lint-commits.mjs [git revision range]
import { execFileSync } from 'node:child_process';

const SUBJECT = /^(feat|fix|refactor|perf|test|docs|style|build|ci|chore|merge)(\([a-z0-9-]+\))?: [^A-Z\s].*[^.\s]$/;
const AI_ATTRIBUTION =
  /co-authored-by:.*\b(claude|copilot|codex|cursor|gemini|chatgpt)\b|generated with|noreply@anthropic\.com/i;

const range = process.argv[2] ?? 'origin/main..HEAD';
const log = execFileSync('git', ['log', '--format=%h%x00%s%x00%b%x01', range], { encoding: 'utf8' });

let failed = false;
for (const entry of log.split('\x01')) {
  const [hash, subject, body] = entry.trim().split('\0');
  if (!hash) continue;
  const problems = [
    !SUBJECT.test(subject) && 'subject must be "type: summary" or "type(scope): summary", lowercase, no full stop',
    subject.length > 72 && `subject is ${subject.length} characters; keep it to 72`,
    AI_ATTRIBUTION.test(body) && 'no AI attribution',
  ].filter(Boolean);
  for (const problem of problems) {
    failed = true;
    console.error(`${hash} ${subject}\n  ${problem}`);
  }
}
process.exit(failed ? 1 : 0);
