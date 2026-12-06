import { NextRequest, NextResponse } from 'next/server';
import { utf8ByteLength } from './webCrypto';

export interface IncomingHeaders {
  authorization?: string;
  cookie?: string;
  origin?: string;
  host?: string;
  'x-forwarded-host'?: string;
  'x-forwarded-proto'?: string;
  'x-forwarded-for'?: string | string[];
  'x-requested-with'?: string;
  'content-type'?: string;
  'content-length'?: string;
  [key: string]: string | string[] | undefined;
}

export interface ApiRequest {
  method: string;
  path: string;
  originalUrl: string;
  headers: IncomingHeaders;
  query: Record<string, string | string[] | undefined>;
  params: Record<string, string>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  ip?: string;
  secure?: boolean;
}

export interface ApiResponse {
  headersSent: boolean;
  status(code: number): ApiResponse;
  json(body: unknown): ApiResponse;
  send(body?: unknown): ApiResponse;
  setHeader(name: string, value: string | string[]): void;
  getHeader(name: string): string | string[] | undefined;
}

export type RouteNext = () => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RouteHandler = (req: any, res: ApiResponse, next: RouteNext) => unknown | Promise<unknown>;

export interface NextRouteApp {
  get(path: string, ...handlers: RouteHandler[]): void;
  post(path: string, ...handlers: RouteHandler[]): void;
  put(path: string, ...handlers: RouteHandler[]): void;
  patch(path: string, ...handlers: RouteHandler[]): void;
  delete(path: string, ...handlers: RouteHandler[]): void;
  use(pathOrHandler: string | RouteHandler, ...handlers: RouteHandler[]): void;
}

interface RegisteredRoute {
  method: string;
  pattern: string;
  segments: string[];
  handlers: RouteHandler[];
}

interface RegisteredMiddleware {
  prefix: string | null;
  handlers: RouteHandler[];
}

type ErrorHandler = (err: unknown, req: ApiRequest, res: ApiResponse, next: () => void) => unknown;

function normalizePath(p: string): string {
  if (!p || p === '/') return '/';
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

function matchRoute(
  routeSegments: string[],
  reqSegments: string[]
): Record<string, string> | null {
  if (routeSegments.length !== reqSegments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < routeSegments.length; i++) {
    const expected = routeSegments[i];
    const actual = reqSegments[i];
    if (expected.startsWith(':')) {
      const key = expected.slice(1);
      try {
        params[key] = decodeURIComponent(actual);
      } catch {
        params[key] = actual;
      }
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

class ResponseAdapter implements ApiResponse {
  headersSent = false;
  statusCode = 200;
  private headerMap = new Map<string, string>();
  private setCookies: string[] = [];
  private bodyPayload: string | null = null;
  private isJsonBody = false;

  status(code: number): ApiResponse {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string | string[]): void {
    const lower = name.toLowerCase();
    if (lower === 'set-cookie') {
      const items = Array.isArray(value) ? value : [value];
      this.setCookies = items;
      return;
    }
    this.headerMap.set(lower, Array.isArray(value) ? value.join(', ') : value);
  }

  getHeader(name: string): string | string[] | undefined {
    const lower = name.toLowerCase();
    if (lower === 'set-cookie') {
      return this.setCookies.length > 0 ? this.setCookies : undefined;
    }
    return this.headerMap.get(lower);
  }

  json(body: unknown): ApiResponse {
    this.isJsonBody = true;
    this.bodyPayload = JSON.stringify(body);
    this.headersSent = true;
    return this;
  }

  send(body?: unknown): ApiResponse {
    if (body === undefined || body === null) {
      this.bodyPayload = '';
    } else if (typeof body === 'object') {
      this.isJsonBody = true;
      this.bodyPayload = JSON.stringify(body);
    } else {
      this.bodyPayload = String(body);
    }
    this.headersSent = true;
    return this;
  }

  toNextResponse(): NextResponse {
    const headers = new Headers();
    for (const [k, v] of this.headerMap.entries()) {
      headers.set(k, v);
    }
    if (this.isJsonBody && !headers.has('content-type')) {
      headers.set('content-type', 'application/json; charset=utf-8');
    }
    for (const cookie of this.setCookies) {
      headers.append('Set-Cookie', cookie);
    }
    if (this.statusCode === 204 || this.statusCode === 304) {
      return new NextResponse(null, { status: this.statusCode, headers });
    }
    return new NextResponse(this.bodyPayload ?? '', {
      status: this.statusCode,
      headers,
    });
  }
}

export class NextApiRouter implements NextRouteApp {
  private routes: RegisteredRoute[] = [];
  private middlewares: RegisteredMiddleware[] = [];
  private errorHandlers: ErrorHandler[] = [];

  private addRoute(method: string, pattern: string, handlers: RouteHandler[]): void {
    const clean = normalizePath(pattern);
    const segments = clean === '/' ? [] : clean.slice(1).split('/');
    this.routes.push({
      method: method.toUpperCase(),
      pattern: clean,
      segments,
      handlers,
    });
  }

  get(path: string, ...handlers: RouteHandler[]): void {
    this.addRoute('GET', path, handlers);
  }

  post(path: string, ...handlers: RouteHandler[]): void {
    this.addRoute('POST', path, handlers);
  }

  put(path: string, ...handlers: RouteHandler[]): void {
    this.addRoute('PUT', path, handlers);
  }

  patch(path: string, ...handlers: RouteHandler[]): void {
    this.addRoute('PATCH', path, handlers);
  }

  delete(path: string, ...handlers: RouteHandler[]): void {
    this.addRoute('DELETE', path, handlers);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  use(pathOrHandler: string | RouteHandler | any, ...rest: any[]): void {
    if (typeof pathOrHandler === 'function') {
      const fn = pathOrHandler;
      if (fn.length === 4) {
        this.errorHandlers.push(fn as ErrorHandler);
      } else {
        this.middlewares.push({ prefix: null, handlers: [fn, ...rest] });
      }
      return;
    }
    const prefix = normalizePath(pathOrHandler);
    for (const h of rest) {
      if (typeof h === 'function' && h.length === 4) {
        this.errorHandlers.push(h as ErrorHandler);
      }
    }
    const normalHandlers = rest.filter((h) => typeof h === 'function' && h.length !== 4);
    if (normalHandlers.length > 0) {
      this.middlewares.push({ prefix, handlers: normalHandlers });
    }
  }

  async handle(nextReq: NextRequest): Promise<NextResponse> {
    const url = new URL(nextReq.url);
    const reqPath = normalizePath(url.pathname);
    const reqSegments = reqPath === '/' ? [] : reqPath.slice(1).split('/');

    const headersObj: Record<string, string | string[] | undefined> = {};
    nextReq.headers.forEach((value, key) => {
      headersObj[key.toLowerCase()] = value;
    });

    const queryObj: Record<string, string | string[] | undefined> = {};
    url.searchParams.forEach((value, key) => {
      const existing = queryObj[key];
      if (existing === undefined) {
        queryObj[key] = value;
      } else if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        queryObj[key] = [existing, value];
      }
    });

    let parsedBody: unknown = {};
    const method = nextReq.method.toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const contentType = (headersObj['content-type'] as string | undefined) || '';
      const contentLength = Number(headersObj['content-length'] || 0);
      const maxBytes = 5 * 1024 * 1024;
      if (contentLength > maxBytes) {
        return NextResponse.json({ error: 'Request payload exceeds 5MB limit.' }, { status: 413 });
      }
      const rawText = await nextReq.text().catch(() => '');
      if (utf8ByteLength(rawText) > maxBytes) {
        return NextResponse.json({ error: 'Request payload exceeds 5MB limit.' }, { status: 413 });
      }
      if (rawText.trim()) {
        if (contentType.toLowerCase().includes('application/json') || rawText.trimStart().startsWith('{') || rawText.trimStart().startsWith('[')) {
          try {
            parsedBody = JSON.parse(rawText);
          } catch {
            return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
          }
        } else {
          parsedBody = rawText;
        }
      }
    }

    const fwdFor = (headersObj['x-forwarded-for'] as string | undefined) || (headersObj['cf-connecting-ip'] as string | undefined) || '';
    const fwdProto = (headersObj['x-forwarded-proto'] as string | undefined) || '';
    const isHttps = fwdProto === 'https' || url.protocol === 'https:';

    const req: ApiRequest = {
      method,
      path: reqPath,
      originalUrl: `${url.pathname}${url.search}`,
      headers: headersObj,
      query: queryObj,
      params: {},
      body: parsedBody,
      ip: fwdFor ? fwdFor.split(',')[0].trim() : undefined,
      secure: isHttps,
    };

    const res = new ResponseAdapter();

    try {
      for (const mw of this.middlewares) {
        if (res.headersSent) break;
        if (mw.prefix && reqPath !== mw.prefix && !reqPath.startsWith(`${mw.prefix}/`)) {
          continue;
        }
        for (const fn of mw.handlers) {
          if (res.headersSent) break;
          let calledNext = false;
          await fn(req, res, () => {
            calledNext = true;
          });
          if (!calledNext) {
            break;
          }
        }
        if (res.headersSent) {
          return res.toNextResponse();
        }
      }

      for (const route of this.routes) {
        if (route.method !== method) continue;
        const matchedParams = matchRoute(route.segments, reqSegments);
        if (!matchedParams) continue;
        req.params = matchedParams;

        for (const fn of route.handlers) {
          if (res.headersSent) break;
          let calledNext = false;
          await fn(req, res, () => {
            calledNext = true;
          });
          if (!calledNext) {
            break;
          }
        }
        if (res.headersSent) {
          return res.toNextResponse();
        }
      }

      if (!res.headersSent) {
        res.status(404).json({ error: 'API endpoint not found' });
      }
      return res.toNextResponse();
    } catch (err) {
      for (const errHandler of this.errorHandlers) {
        if (res.headersSent) break;
        await errHandler(err, req, res, () => {});
      }
      if (!res.headersSent) {
        console.error('Unhandled API error:', err);
        res.status(500).json({ error: 'Internal server error.' });
      }
      return res.toNextResponse();
    }
  }
}
