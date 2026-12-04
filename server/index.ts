import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH } from './db.ts';
import { core } from './routes/core.ts';
import { planning } from './routes/planning.ts';
import { HttpError } from './util.ts';

const app = express();
app.use(express.json({ limit: '50mb' }));
app.use('/api', core, planning);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Serve the built client in production (`npm start`).
const dist = path.resolve(import.meta.dirname, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = err instanceof HttpError ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
});

// API_PORT (not PORT) so dev tools that set PORT for the web server don't collide with the API.
const port = Number(process.env.API_PORT ?? 3001);
// Bind to localhost only: this holds your financial data.
app.listen(port, '127.0.0.1', () => {
  console.log(`Finance API on http://localhost:${port}  (db: ${DB_PATH})`);
});
