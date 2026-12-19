// Client-side anti-spam & abuse guards for external third-party APIs:
//   - Honeypot input check to trap blind form-filling bots
//   - Query sanitization & junk-repeat rejection
//   - Sliding-window per-feature quota persisted in sessionStorage
//   - Single-flight in-memory request deduplication

export class RateLimitError extends Error {
  readonly retryAfterSec: number;
  constructor(message: string, retryAfterSec: number) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

type QuotaBucket = 'search' | 'route' | 'roads';

interface BucketRule {
  windowMs: number;
  maxCalls: number;
  minGapMs: number;
  label: string;
}

const RULES: Record<QuotaBucket, BucketRule> = {
  // No minimum gap here: the search boxes wait for a pause in typing instead, and
  // a gap would reject normal typing with "please wait" messages.
  search: { windowMs: 60_000, maxCalls: 40, minGapMs: 0, label: 'location searches' },
  route: { windowMs: 60_000, maxCalls: 8, minGapMs: 1200, label: 'route checks' },
  roads: { windowMs: 60_000, maxCalls: 6, minGapMs: 2000, label: 'road area loads' },
};

const STORAGE_PREFIX = 'warp-rl-v1:';
const memoryWindows = new Map<QuotaBucket, number[]>();
const inflight = new Map<string, Promise<unknown>>();

/** Returns true if a bot populated the off-screen honeypot decoy input. */
export function isHoneypotTripped(): boolean {
  const hp = document.getElementById('search-hp') as HTMLInputElement | null;
  return Boolean(hp && hp.value.trim().length > 0);
}

/** Clean search input and drop obvious automated gibberish/overflow payloads. */
export function sanitizeSearchQuery(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2) return '';
  if (cleaned.length > 120) return cleaned.slice(0, 120);
  // Reject 6+ repeated identical non-space characters (e.g. "1111111", "aaaaaaa").
  if (/(.)\1{5,}/.test(cleaned)) return '';
  return cleaned;
}

/**
 * Enforce sliding-window rate limits per feature before making network requests.
 * Throws `RateLimitError` when callers exceed burst or per-minute quotas.
 */
export function consumeQuota(bucket: QuotaBucket): void {
  if (isHoneypotTripped()) {
    throw new RateLimitError('Automated input blocked.', 60);
  }

  const rule = RULES[bucket];
  const now = Date.now();
  const cutoff = now - rule.windowMs;
  const stamps = loadStamps(bucket).filter((t) => t > cutoff);

  const last = stamps[stamps.length - 1] ?? 0;
  if (last > 0 && now - last < rule.minGapMs) {
    const waitSec = Math.max(1, Math.ceil((rule.minGapMs - (now - last)) / 1000));
    throw new RateLimitError(`Please wait a moment between ${rule.label}.`, waitSec);
  }

  if (stamps.length >= rule.maxCalls) {
    const retrySec = Math.max(1, Math.ceil((stamps[0] + rule.windowMs - now) / 1000));
    throw new RateLimitError(
      `Too many ${rule.label} right now. Try again in ${retrySec}s.`,
      retrySec
    );
  }

  stamps.push(now);
  saveStamps(bucket, stamps);
}

/** Share a single live upstream request when identical calls overlap concurrently. */
export function dedupeInflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const task = fn().finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, task);
  return task;
}

function loadStamps(bucket: QuotaBucket): number[] {
  const mem = memoryWindows.get(bucket);
  if (mem) return mem;
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${bucket}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'number') : [];
  } catch {
    return [];
  }
}

function saveStamps(bucket: QuotaBucket, stamps: number[]): void {
  memoryWindows.set(bucket, stamps);
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${bucket}`, JSON.stringify(stamps));
  } catch {
    // Ignore storage quota errors in restricted/private mode.
  }
}
