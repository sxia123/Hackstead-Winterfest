// Hardened serverless relay for US Census Bureau exact street-address lookup.
// Replaces the open rewrite proxy with method checks, fetch-metadata/bot
// filtering, per-IP sliding-window rate limiting, strict query sanitization,
// and CDN edge caching.

interface ReqLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  url?: string;
  socket?: { remoteAddress?: string };
}

interface ResLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

const CENSUS_ENDPOINT = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const WINDOW_MS = 60_000;
// Suggestions while typing use a few lookups per address.
const MAX_REQUESTS_PER_IP = 60;
const BOT_UA_RE = /\b(curl|wget|python|requests|scrapy|httpclient|go-http|java\/|perl|ruby|php|bot|spider|crawl|slurp)\b/i;

const ipBuckets = new Map<string, number[]>();

function firstHeader(headers: ReqLike['headers'], name: string): string {
  const val = headers[name];
  return Array.isArray(val) ? (val[0] ?? '') : (val ?? '');
}

function clientIp(req: ReqLike): string {
  const forwarded = firstHeader(req.headers, 'x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const realIp = firstHeader(req.headers, 'x-real-ip');
  return realIp.trim() || req.socket?.remoteAddress || 'unknown';
}

function checkIpLimit(ip: string): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  const stamps = (ipBuckets.get(ip) ?? []).filter((t) => t > cutoff);

  if (ipBuckets.size > 2000) ipBuckets.clear();

  if (stamps.length >= MAX_REQUESTS_PER_IP) {
    ipBuckets.set(ip, stamps);
    const oldest = stamps[0] ?? now;
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000)),
    };
  }

  stamps.push(now);
  ipBuckets.set(ip, stamps);
  return {
    allowed: true,
    remaining: Math.max(0, MAX_REQUESTS_PER_IP - stamps.length),
    retryAfterSec: 0,
  };
}

function sendJson(res: ResLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

export default async function handler(req: ReqLike, res: ResLike): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  const fetchSite = firstHeader(req.headers, 'sec-fetch-site').toLowerCase();
  const ua = firstHeader(req.headers, 'user-agent').trim();
  if (fetchSite === 'cross-site') {
    sendJson(res, 403, { error: 'Cross-site requests are blocked' });
    return;
  }
  if (!ua || (fetchSite !== 'same-origin' && BOT_UA_RE.test(ua))) {
    sendJson(res, 403, { error: 'Automated requests blocked' });
    return;
  }

  const limit = checkIpLimit(clientIp(req));
  res.setHeader('X-RateLimit-Limit', String(MAX_REQUESTS_PER_IP));
  res.setHeader('X-RateLimit-Remaining', String(limit.remaining));
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
    return;
  }

  const url = new URL(req.url ?? '/api/census-geocode', 'http://localhost');
  const rawAddress = (url.searchParams.get('address') ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (rawAddress.length < 4 || rawAddress.length > 140) {
    sendJson(res, 400, { error: 'Address must be between 4 and 140 characters.' });
    return;
  }

  const upstreamParams = new URLSearchParams({
    address: rawAddress,
    benchmark: 'Public_AR_Current',
    format: 'json',
  });

  try {
    const upstream = await fetch(`${CENSUS_ENDPOINT}?${upstreamParams}`, {
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json' },
    });
    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (upstream.ok) {
      res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=604800');
    }
    res.end(text);
  } catch {
    sendJson(res, 502, { error: 'Upstream geocoder unavailable' });
  }
}
