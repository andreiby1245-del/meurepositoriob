import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL no arquivo .env.');
export default defineConfig({ dialect: 'postgresql', schema: './src/db/schema.ts', dbCredentials: { url: process.env.DATABASE_URL } });
