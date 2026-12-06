import { getCloudflareContext } from '@opennextjs/cloudflare';

export function getCloudflareEnv(): Record<string, unknown> | undefined {
  try {
    const ctx = getCloudflareContext();
    return ctx?.env as unknown as Record<string, unknown> | undefined;
  } catch {
    return undefined;
  }
}

export function getRuntimeEnvVar(name: string): string {
  const cfEnv = getCloudflareEnv();
  const cfVal = cfEnv?.[name];
  if (typeof cfVal === 'string' && cfVal.trim()) {
    return cfVal;
  }
  const procVal = process.env[name];
  return typeof procVal === 'string' ? procVal : '';
}

export function isCloudflareRuntimeEnv(): boolean {
  if (getCloudflareEnv() !== undefined) {
    return true;
  }
  return (
    Boolean(getRuntimeEnvVar('CF_PAGES')) ||
    Boolean(getRuntimeEnvVar('CLOUDFLARE')) ||
    Boolean(getRuntimeEnvVar('CF_WORKER_NAME')) ||
    typeof (globalThis as { WebSocketPair?: unknown }).WebSocketPair !== 'undefined'
  );
}

export function isServerlessRuntimeEnv(): boolean {
  return isCloudflareRuntimeEnv() || Boolean(getRuntimeEnvVar('VERCEL'));
}
