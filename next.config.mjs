/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ['*'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '**' },
      { protocol: 'http', hostname: '**' },
    ],
  },
  // BigInt columns (file_size, views) are serialised by lib/json.js before
  // leaving a route handler — Next cannot JSON.stringify BigInt on its own.
  experimental: {},
};

export default nextConfig;
