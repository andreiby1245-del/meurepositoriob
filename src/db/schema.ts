import { pgTable, text, jsonb, timestamp } from 'drizzle-orm/pg-core';
import type { Workspace } from '@/lib/model';

export const workspaces = pgTable('botforge_workspaces', {
  id: text('id').primaryKey(),
  data: jsonb('data').$type<Workspace>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
