import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['baileys', 'sharp', 'node-webpmux', 'qrcode', 'qrcode-terminal'],
  outputFileTracingIncludes: {
    '/api/export': ['./src/bot/*.mjs', './src/bot/*.html', './src/bot/*.js', './src/bot/*.css'],
    '/api/update': ['./src/bot/*.mjs', './src/bot/*.html', './src/bot/*.js', './src/bot/*.css'],
  },
};

export default nextConfig;
