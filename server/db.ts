import { neon } from '@neondatabase/serverless';

/** Create a Neon query client from server-only configuration. Never import this in browser code. */
export function getDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured. Copy .env.example to .env and set your Neon connection string.');
  }
  return neon(connectionString);
}
