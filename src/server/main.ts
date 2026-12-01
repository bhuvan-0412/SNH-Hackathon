import { mkdirSync } from 'node:fs';
import { startServer } from './server.ts';

mkdirSync('data', { recursive: true });
const { port } = await startServer({
  dbPath: process.env.DB_PATH ?? 'data/waypoint.db',
  port: Number(process.env.PORT ?? 8787),
  dist: 'dist',
});
console.log(`Waypoint server on http://localhost:${port}`);
