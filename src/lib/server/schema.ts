import { blob, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const printRequests = sqliteTable('print_requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  keyHash: text('key_hash').notNull().unique(),
  fingerprint: text('fingerprint').notNull(),
  expiresAt: integer('expires_at').notNull(),
  successJson: text('success_json')
}, table => [index('print_requests_expiry').on(table.expiresAt)]);

export const rollStock = sqliteTable('roll_stock', {
  slot: text('slot', { enum: ['Left', 'Right'] }).primaryKey(),
  stockId: text('stock_id').notNull()
});

export const labels = sqliteTable('labels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind', { enum: ['label', 'template'] }).notNull().default('label'),
  name: text('name').notNull(),
  text: text('text').notNull(),
  fontFamily: text('font_family').notNull().default('Helvetica-Bold'),
  contentJson: text('content_json'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull()
});

// Append-only render snapshots, intentionally without a source-record foreign key.
export const printHistory = sqliteTable('print_history', {
  id: integer('id').primaryKey({autoIncrement:true}),
  status: text('status', {enum:['pending','submitted','failed']}).notNull(),
  printedAt: text('printed_at').notNull(),
  entryJson: text('entry_json').notNull(),
  svg: blob('svg', {mode:'buffer'}).notNull(),
  pdf: blob('pdf', {mode:'buffer'}).notNull()
});

export type LabelRow = typeof labels.$inferSelect;
export type NewLabelRow = typeof labels.$inferInsert;
