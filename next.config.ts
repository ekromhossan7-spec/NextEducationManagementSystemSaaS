import type { NextConfig } from 'next';

const extraDevOrigins = [
  ...(process.env.NG_ALLOWED_HOSTS || '').split(','),
  process.env.APP_URL || '',
]
  .map((entry) => {
    const trimmed = entry.trim();
    if (!trimmed) return '';
    try {
      return trimmed.includes('://') ? new URL(trimmed).hostname : trimmed;
    } catch {
      return trimmed;
    }
  })
  .filter(Boolean);

const nextConfig: NextConfig = {
  output: 'standalone',
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ['@libsql/client'],
  allowedDevOrigins: Array.from(
    new Set([
      '127.0.0.1',
      'localhost',
      '**.run.app',
      '*.run.app',
      '*.asia-east1.run.app',
      '*.asia-southeast1.run.app',
      'aistudio.google.com',
      '**.aistudio.google.com',
      'makersuite.google.com',
      '**.corp.google.com',
      '**.googleusercontent.com',
      ...extraDevOrigins,
    ])
  ),
};

export default nextConfig;
