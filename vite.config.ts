// Vite settings.
//
// The only thing we change is a small relay ("proxy") for the US Census
// address lookup. Browsers block pages from calling the Census site directly
// (it doesn't send the CORS header that allows it), so the page calls our own
// path /api/census-geocode and the dev server passes the request on.
// On Vercel, the same path is relayed by the rule in vercel.json.

import { defineConfig } from 'vite';

const censusRelay = {
  '/api/census-geocode': {
    target: 'https://geocoding.geo.census.gov',
    changeOrigin: true,
    // /api/census-geocode?address=... -> /geocoder/locations/onelineaddress?address=...
    rewrite: (path: string) =>
      path.replace(/^\/api\/census-geocode/, '/geocoder/locations/onelineaddress'),
  },
};

export default defineConfig({
  server: { proxy: censusRelay }, // npm run dev
  preview: { proxy: censusRelay }, // npm run preview
});
