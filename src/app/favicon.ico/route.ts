import { initializeDatabase, queryOne } from '../api/_backend/db';
import { getR2Bucket } from '../api/_backend/r2Storage';

export const dynamic = 'force-dynamic';

const DEFAULT_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#1D4ED8"/>
  <path d="M32 14L10 25L32 36L54 25L32 14Z" fill="#FFFFFF"/>
  <path d="M18 31V43C18 46.5 24.3 50 32 50C39.7 50 46 46.5 46 43V31L32 38L18 31Z" fill="#DBEAFE"/>
  <rect x="50" y="25" width="3" height="17" rx="1.5" fill="#93C5FD"/>
  <circle cx="51.5" cy="43.5" r="2.5" fill="#FFFFFF"/>
</svg>`;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate',
};

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function GET(): Promise<Response> {
  try {
    await initializeDatabase();
    const row = await queryOne<{ config_json: string }>(
      'SELECT config_json FROM login_page_configs WHERE id = 1'
    );

    if (row?.config_json) {
      const parsed = JSON.parse(row.config_json) as { faviconUrl?: string };
      const faviconUrl = typeof parsed?.faviconUrl === 'string' ? parsed.faviconUrl.trim() : '';

      if (faviconUrl.startsWith('data:')) {
        const b64Match = faviconUrl.match(/^data:(image\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$/i);
        if (b64Match) {
          const mimeType = b64Match[1].toLowerCase();
          const bytes = decodeBase64ToBytes(b64Match[2]);
          const body = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
          return new Response(body, {
            status: 200,
            headers: {
              'Content-Type': mimeType,
              ...NO_CACHE_HEADERS,
            },
          });
        }

        const svgTextMatch = faviconUrl.match(/^data:(image\/svg\+xml)(?:;[^,]*)?,(.+)$/i);
        if (svgTextMatch) {
          const svgMarkup = decodeURIComponent(svgTextMatch[2]);
          return new Response(svgMarkup, {
            status: 200,
            headers: {
              'Content-Type': 'image/svg+xml',
              ...NO_CACHE_HEADERS,
            },
          });
        }
      }

      if (faviconUrl.startsWith('/api/storage/')) {
        const key = faviconUrl.slice('/api/storage/'.length);
        const bucket = getR2Bucket();
        if (bucket && key) {
          const obj = await bucket.get(key);
          if (obj?.body) {
            const contentType = obj.httpMetadata?.contentType || 'image/png';
            return new Response(obj.body, {
              status: 200,
              headers: {
                'Content-Type': contentType,
                ...NO_CACHE_HEADERS,
              },
            });
          }
        }
      }

      if (/^https?:\/\//i.test(faviconUrl)) {
        const upstream = await fetch(faviconUrl);
        if (upstream.ok && upstream.body) {
          const contentType = upstream.headers.get('content-type') || 'image/png';
          return new Response(upstream.body, {
            status: 200,
            headers: {
              'Content-Type': contentType,
              ...NO_CACHE_HEADERS,
            },
          });
        }
      }
    }
  } catch (err) {
    console.error('Dynamic favicon lookup failed:', err);
  }

  return new Response(DEFAULT_FAVICON_SVG, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml',
      ...NO_CACHE_HEADERS,
    },
  });
}
