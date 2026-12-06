// In-memory session token store (never stored in localStorage or sessionStorage)
let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const rawApiBaseUrl = (process.env.NEXT_PUBLIC_API_BASE_URL || '').trim();
const API_BASE_URL =
  rawApiBaseUrl === '/'
    ? ''
    : rawApiBaseUrl.replace(/\/+$/, '').replace(/\/api$/i, '');

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const targetUrl =
    API_BASE_URL && path.startsWith('/')
      ? `${API_BASE_URL}${path}`
      : path;

  const response = await fetch(targetUrl, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');

  if (!isJson) {
    const rawText = await response.text().catch(() => '');
    const looksLikeHtml = rawText.trimStart().startsWith('<');
    throw new ApiError(
      response.status === 405
        ? 'Backend API unavailable (HTTP 405): static-only hosting cannot run server routes. Deploy with Next.js server/Cloudflare Workers or configure NEXT_PUBLIC_API_BASE_URL.'
        : looksLikeHtml
          ? 'API server unreachable: received HTML instead of JSON. Ensure Next.js API routes are deployed or set NEXT_PUBLIC_API_BASE_URL.'
          : `Unexpected non-JSON response (${response.status}).`,
      response.status || 502
    );
  }

  const data = await response.json();

  if (!response.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed with status ${response.status}`;
    if (
      response.status === 401 &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/setup-super-admin') &&
      !path.startsWith('/api/auth/register') &&
      !path.startsWith('/api/auth/bootstrap-status') &&
      !path.startsWith('/api/auth/me')
    ) {
      inMemoryToken = null;
      unauthorizedHandler?.();
    }
    throw new ApiError(message, response.status);
  }

  return data as T;
}
