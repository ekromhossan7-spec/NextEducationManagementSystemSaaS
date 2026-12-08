import type { NextRouteApp as Express, ApiRequest as Request, ApiResponse as Response } from '../router';
import { getR2Bucket } from '../r2Storage';

export function registerStorageRoutes(app: Express): void {
  app.get('/api/storage/:prefix/:filename', async (req: Request, res: Response) => {
    try {
      const prefix = req.params.prefix;
      const filename = req.params.filename;
      if (!prefix || !filename) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      const key = `${prefix}/${filename}`;

      const bucket = getR2Bucket();
      if (!bucket) {
        res.status(503).json({ error: 'R2 bucket binding not configured' });
        return;
      }

      const object = await bucket.get(key);
      if (!object || !object.body) {
        res.status(404).json({ error: 'File not found in R2 storage' });
        return;
      }

      const contentType = object.httpMetadata?.contentType || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      const reader = object.body.getReader();
      const chunks: Uint8Array[] = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }

      const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
      const combined = new Uint8Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.length;
      }

      res.status(200).send(combined);
    } catch (err) {
      console.error('R2 get object failed:', err);
      res.status(500).json({ error: 'Failed to retrieve file from storage' });
    }
  });
}
