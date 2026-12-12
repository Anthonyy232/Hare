import { matchesDomain, normalizeHost } from '../hostname';

type Rule = { type: 'regex'; pattern: RegExp } | { type: 'domain'; pattern: string };

function parseRule(line: string): Rule {
  if (line.startsWith('/') && line.endsWith('/')) {
    return { type: 'regex', pattern: new RegExp(line.slice(1, -1), 'i') };
  }
  if (line.startsWith('/')) throw new Error('Regular expressions must end with /');
  const normalized = line.replace(/^\*\./, '');
  const url = new URL(normalized.includes('://') ? normalized : `https://${normalized}`);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    /[\s*]/.test(normalized)
  )
    throw new Error('Invalid domain');
  return { type: 'domain', pattern: normalizeHost(url.hostname) };
}

function parseBlacklist(blacklist: string): Array<{ line: string; rule: Rule | null }> {
  return blacklist.split('\n').map(line => {
    try {
      return { line, rule: line.trim() ? parseRule(line.trim()) : null };
    } catch {
      return { line, rule: null };
    }
  });
}

export function validateBlacklist(blacklist: string): string[] {
  return parseBlacklist(blacklist).flatMap(({ line, rule }, index) =>
    line.trim() && !rule ? [`Line ${index + 1}: enter a valid domain, URL, or /regular expression/.`] : [],
  );
}

function matches(rule: Rule | null, hostname: string): boolean {
  return rule !== null && (rule.type === 'regex' ? rule.pattern.test(hostname) : matchesDomain(hostname, rule.pattern));
}

export function isBlacklisted(blacklist: string, ...hostnames: string[]): boolean {
  return parseBlacklist(blacklist).some(({ rule }) => hostnames.some(host => matches(rule, host)));
}

export function includeSite(blacklist: string, hostname: string): string | null {
  const host = normalizeHost(hostname);
  const remaining = parseBlacklist(blacklist).filter(({ rule }) => rule?.type !== 'domain' || rule.pattern !== host);
  if (remaining.some(({ rule }) => matches(rule, hostname))) return null;
  return remaining.map(({ line }) => line).join('\n');
}
