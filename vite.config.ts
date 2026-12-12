// Vite settings.
//
// Relays /api/census-geocode to the US Census Bureau (browsers block direct
// calls due to missing CORS headers) with the same anti-abuse checks enforced
// in production (api/census-geocode.ts): GET-only, parameter lock, length
// bounds, bot User-Agent guard, and per-IP sliding-window rate limiting.

import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const WINDOW_MS = 60_000;
const MAX_REQ_PER_IP = 30;
const BOT_UA_RE = /\b(curl|wget|python|requests|scrapy|httpclient|go-http|java\/|perl|ruby|php|bot|spider|crawl|slurp)\b/i;

function censusGuardPlugin(): Plugin {
  const buckets = new Map<string, number[]>();

  const attachGuard = (middlewares: {
    use: (
      path: string,
      fn: (
        req: {
          method?: string;
          url?: string;
          headers: Record<string, string | string[] | undefined>;
          socket?: { remoteAddress?: string };
        },
        res: {
          statusCode: number;
          setHeader(k: string, v: string): void;
          end(body?: string): void;
        },
        next: () => void
      ) => void
    ) => void;
  }) => {
    middlewares.use('/api/census-geocode', (req, res, next) => {
      const sendErr = (status: number, msg: string) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: msg }));
      };

      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return sendErr(405, 'Method not allowed');
      }

      const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
      const ua = String(req.headers['user-agent'] ?? '').trim();
      if (fetchSite === 'cross-site') {
        return sendErr(403, 'Cross-site requests blocked');
      }
      if (!ua || (fetchSite !== 'same-origin' && BOT_UA_RE.test(ua))) {
        return sendErr(403, 'Automated requests blocked');
      }

      const now = Date.now();
      const ip = req.socket?.remoteAddress ?? 'local';
      const stamps = (buckets.get(ip) ?? []).filter((t) => t > now - WINDOW_MS);
      if (stamps.length >= MAX_REQ_PER_IP) {
        buckets.set(ip, stamps);
        res.setHeader('Retry-After', '60');
        return sendErr(429, 'Too many requests');
      }
      stamps.push(now);
      buckets.set(ip, stamps);

      const parsed = new URL(req.url ?? '/', 'http://localhost');
      const addr = (parsed.searchParams.get('address') ?? '')
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim();
      if (addr.length < 4 || addr.length > 140) {
        return sendErr(400, 'Address must be 4-140 characters');
      }

      // Lock downstream query params to safe US Census defaults.
      const clean = new URLSearchParams({
        address: addr,
        benchmark: 'Public_AR_Current',
        format: 'json',
      });
      req.url = `/?${clean.toString()}`;
      next();
    });
  };

  return {
    name: 'census-anti-spam-guard',
    configureServer(server) {
      attachGuard(server.middlewares);
    },
    configurePreviewServer(server) {
      attachGuard(server.middlewares);
    },
  };
}

const censusRelay = {
  '/api/census-geocode': {
    target: 'https://geocoding.geo.census.gov',
    changeOrigin: true,
    rewrite: (path: string) =>
      path.replace(/^\/api\/census-geocode/, '/geocoder/locations/onelineaddress'),
  },
};

export default defineConfig({
  plugins: [censusGuardPlugin()],
  server: { proxy: censusRelay },
  preview: { proxy: censusRelay },
});
