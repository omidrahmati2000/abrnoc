import type { NextConfig } from 'next';
import path from 'node:path';

const config: NextConfig = {
  output: 'standalone',
  basePath: '/admin',                       // Caddy sends /admin/* here; the API stays on /api/*
  outputFileTracingRoot: path.join(__dirname, '../../'),
  poweredByHeader: false,
  reactStrictMode: true,
  async rewrites() {                        // makes `next dev` / a bare container work without Caddy
    return [{ source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://localhost:3001'}/api/:path*`, basePath: false }];
  },
};
export default config;
