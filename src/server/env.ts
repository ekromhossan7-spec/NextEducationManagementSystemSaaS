import { getCloudflareContext } from '@opennextjs/cloudflare';

const CLOUDFLARE_CONTEXT_SYMBOL = Symbol.for('__cloudflare-context__');
const RESOLVED_SECRETS_SYMBOL = Symbol.for('__edumanage_resolved_cf_secrets__');

const KNOWN_CLOUDFLARE_ENV_KEYS = [
  'TURSO_DATABASE_URL',
  'TURSO_AUTH_TOKEN',
  'SESSION_SECRET',
  'SUPER_ADMIN_EMAIL',
  'SUPER_ADMIN_PASSWORD',
] as const;

export interface CloudflareContextLike {
  env?: Record<string, unknown>;
  [key: symbol]: unknown;
}

function readGlobalCloudflareContext(): CloudflareContextLike | undefined {
  return (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT_SYMBOL] as
    | CloudflareContextLike
    | undefined;
}

export function getCloudflareContextObject(): CloudflareContextLike | undefined {
  try {
    const ctx = getCloudflareContext();
    if (ctx) return ctx as unknown as CloudflareContextLike;
  } catch {
    // Sync getCloudflareContext throws outside a request (e.g. local Node dev or SSG)
  }
  return readGlobalCloudflareContext();
}

export function getCloudflareEnv(): Record<string, unknown> | undefined {
  return getCloudflareContextObject()?.env;
}

function getResolvedSecretMap(ctx: CloudflareContextLike | undefined): Record<string, string> | undefined {
  if (!ctx) return undefined;
  return ctx[RESOLVED_SECRETS_SYMBOL] as Record<string, string> | undefined;
}

async function resolveEnvEntryValue(raw: unknown): Promise<string> {
  if (typeof raw === 'string') {
    return raw;
  }
  // Support Cloudflare Secrets Store bindings ({ get(): Promise<string> }) if used
  if (raw && typeof raw === 'object' && typeof (raw as { get?: unknown }).get === 'function') {
    try {
      const resolved = await (raw as { get: () => Promise<unknown> }).get();
      return typeof resolved === 'string' ? resolved : '';
    } catch {
      return '';
    }
  }
  return '';
}

export async function prefetchCloudflareSecrets(
  keys: readonly string[] = KNOWN_CLOUDFLARE_ENV_KEYS
): Promise<void> {
  let ctx = getCloudflareContextObject();

  if (!ctx && isCloudflareRuntimeEnv()) {
    try {
      const asyncCtx = await getCloudflareContext({ async: true });
      if (asyncCtx) {
        ctx = asyncCtx as unknown as CloudflareContextLike;
      }
    } catch {
      // Ignore if async context is unavailable
    }
  }

  const cfEnv = ctx?.env;
  if (!ctx || !cfEnv) return;

  const resolvedMap: Record<string, string> = { ...(getResolvedSecretMap(ctx) || {}) };
  for (const key of keys) {
    const val = await resolveEnvEntryValue(cfEnv[key]);
    if (val.trim()) {
      resolvedMap[key] = val;
    }
  }

  try {
    ctx[RESOLVED_SECRETS_SYMBOL] = resolvedMap;
  } catch {
    // Ignore if context object is non-extensible
  }
}

export function getRuntimeEnvVar(name: string): string {
  const ctx = getCloudflareContextObject();
  const resolvedMap = getResolvedSecretMap(ctx);
  const resolvedSecret = resolvedMap?.[name];
  if (typeof resolvedSecret === 'string' && resolvedSecret.trim()) {
    return resolvedSecret;
  }

  const cfVal = ctx?.env?.[name];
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
