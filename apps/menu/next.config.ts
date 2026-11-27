import type { NextConfig } from 'next';
import path from 'node:path';

const config: NextConfig = {
  output: 'standalone',
  basePath: '/m', // served at /m/<qr-token> behind the reverse proxy
  outputFileTracingRoot: path.join(__dirname, '../../'),
  poweredByHeader: false,
};
export default config;
