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

export interface Request {
  method: string;
  path: string;
  originalUrl: string;
  headers: IncomingHeaders;
  query: Record<string, string | string[] | undefined>;
  params: Record<string, string>;
  body: any;
  ip?: string;
  secure?: boolean;
  socket?: { remoteAddress?: string };
}

export interface Response {
  headersSent: boolean;
  status(code: number): Response;
  json(body: unknown): Response;
  send(body?: unknown): Response;
  setHeader(name: string, value: string | string[]): void;
  getHeader(name: string): string | string[] | undefined;
}

export type NextFunction = () => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RouteHandler = (req: any, res: Response, next: NextFunction) => unknown | Promise<unknown>;

export interface Express {
  get(path: string, ...handlers: RouteHandler[]): void;
  post(path: string, ...handlers: RouteHandler[]): void;
  put(path: string, ...handlers: RouteHandler[]): void;
  patch(path: string, ...handlers: RouteHandler[]): void;
  delete(path: string, ...handlers: RouteHandler[]): void;
  use(pathOrHandler: string | RouteHandler, ...handlers: RouteHandler[]): void;
}
