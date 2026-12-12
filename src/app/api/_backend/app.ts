import { NextResponse, type NextRequest } from 'next/server';
import { initializeDatabase } from './db';
import { isServerlessRuntimeEnv } from './env';
import type { ApiRequest, ApiResponse, RouteNext } from './router';
import { NextApiRouter } from './router';
import { registerRoutes } from './routes';

let dbInitPromise: Promise<void> | null = null;
let dbInitialized = false;
let routerInstance: NextApiRouter | null = null;

export async function ensureDatabaseInitialized(): Promise<void> {
  if (dbInitialized) return;
  if (isServerlessRuntimeEnv()) {
    await initializeDatabase();
    dbInitialized = true;
    return;
  }
  if (!dbInitPromise) {
    dbInitPromise = initializeDatabase()
      .then(() => {
        dbInitialized = true;
      })
      .catch((err) => {
        dbInitPromise = null;
        throw err;
      });
  }
  return dbInitPromise;
}

export function createApiRouter(): NextApiRouter {
  const app = new NextApiRouter();

  app.use((_req: ApiRequest, res: ApiResponse, next: RouteNext) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', async (_req: ApiRequest, res: ApiResponse, next: RouteNext) => {
    try {
      await ensureDatabaseInitialized();
    } catch (err) {
      console.error('Database initialization failed:', err);
      const detail = err instanceof Error ? err.message : '';
      const isHttp400OrAuth = /HTTP status (400|401|403)/i.test(detail);
      const isGateway502 = /HTTP status (502|503|504)/i.test(detail);
      const msg = detail.includes('TURSO_DATABASE_URL')
        ? detail
        : isHttp400OrAuth
          ? `Turso rejected the connection (${detail.slice(0, 100)}). Verify TURSO_DATABASE_URL is your database's libsql://<db>-<org>.turso.io URL (not app.turso.tech) and TURSO_AUTH_TOKEN is a valid Database Auth Token (not a Platform API token or Bearer-prefixed value).`
          : isGateway502
            ? `Turso returned a gateway error (${detail.slice(0, 100)}). Check app.turso.tech to ensure the database is active and not Archived (click Unarchive if archived), verify TURSO_DATABASE_URL matches "turso db show <db> --url" (libsql://<db>-<org>.turso.io), and redeploy after updating environment variables.`
            : detail
              ? `Database connection failed (${detail.slice(0, 140)}). Check TURSO_DATABASE_URL and TURSO_AUTH_TOKEN environment variables.`
              : 'Database service unavailable. Verify TURSO_DATABASE_URL and TURSO_AUTH_TOKEN.';
      res.status(503).json({ error: msg });
      return;
    }
    next();
  });

  registerRoutes(app);

  app.use('/api', (err: unknown, _req: ApiRequest, res: ApiResponse, _next: RouteNext) => {
    console.error('Unhandled API error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  return app;
}

export async function dispatchApiRequest(req: NextRequest): Promise<NextResponse> {
  try {
    if (!routerInstance) {
      routerInstance = createApiRouter();
    }
    return await routerInstance.handle(req);
  } catch (err) {
    console.error('Fatal API dispatch error:', err);
    const message = err instanceof Error && err.message ? err.message.slice(0, 200) : 'Internal server error.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
