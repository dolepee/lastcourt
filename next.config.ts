import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Keep Turbopack scoped to this project even if a parent directory has a stray lockfile.
  turbopack: { root: process.cwd() },
};

export default nextConfig;
