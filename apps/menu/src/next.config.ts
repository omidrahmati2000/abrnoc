import type { NextConfig } from 'next';
import path from 'node:path';

const config: NextConfig = {
  output: 'standalone',
  basePath: '/m', // served at /m/<qr-token> behind the reverse proxy
  outputFileTracingRoot: path.join(__dirname, '../../'),
  poweredByHeader: false,
  // In production Caddy sends /api/* to the API; this keeps photos working with `next dev` / a bare container too.
  async rewrites() {
    return [{ source: '/api/public/media/:id', destination: `${process.env.API_URL ?? 'http://localhost:3001'}/api/public/media/:id`, basePath: false }];
  },
};
export default config;
