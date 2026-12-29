#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/805272d1f1b76239a2ac9bbd88dea982c599ea979a71b49353cce5acc7fb8a70/contract';
import startContract from '../../snapshots/805272d1f1b76239a2ac9bbd88dea982c599ea979a71b49353cce5acc7fb8a70/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/9a8e90d0efeb22e57bdfd1bb76acba0db168eaf22732e512f0e1212d4235d2e3/contract';
import endContract from '../../snapshots/9a8e90d0efeb22e57bdfd1bb76acba0db168eaf22732e512f0e1212d4235d2e3/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'Order',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('filledQuantity', 'numeric', {
            notNull: true,
            codecRef: { codecId: 'pg/unboundedint@1' },
          }),
          col('holdingId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('price', 'numeric', { notNull: true, codecRef: { codecId: 'pg/unboundedint@1' } }),
          col('quantity', 'numeric', { notNull: true, codecRef: { codecId: 'pg/unboundedint@1' } }),
          col('side', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('stockId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('Order_side_check_fb47016d', sql`"side" IN ('buy', 'sell')`),
          checkExpression(
            'Order_status_check_3760ebd9',
            sql`"status" IN ('pending', 'partially_filled', 'filled')`,
          ),
          checkExpression('Order_type_check_4d6efb34', sql`"type" IN ('limit', 'market')`),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'OrderFill',
        columns: [
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('fee', 'numeric', { notNull: true, codecRef: { codecId: 'pg/unboundedint@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('orderId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('price', 'numeric', { notNull: true, codecRef: { codecId: 'pg/unboundedint@1' } }),
          col('quantity', 'numeric', { notNull: true, codecRef: { codecId: 'pg/unboundedint@1' } }),
          col('role', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression('OrderFill_role_check_65fba256', sql`"role" IN ('maker', 'taker')`),
        ],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Wallet',
        column: col('lockedBalance', 'int4', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Holding',
        column: 'lockedQuantity',
        type: 'numeric',
        temporaryDefault: sql`0`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'Order_holdingId_idx_342a57ca',
        columns: ['holdingId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'Order_stockId_idx_601a9afb',
        columns: ['stockId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'Order_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderFill',
        index: 'OrderFill_orderId_idx_d284871b',
        columns: ['orderId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Order',
        foreignKey: {
          name: 'Order_holdingId_fkey',
          columns: ['holdingId'],
          references: { schema: 'public', table: 'Holding', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Order',
        foreignKey: {
          name: 'Order_stockId_fkey',
          columns: ['stockId'],
          references: { schema: 'public', table: 'Stock', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Order',
        foreignKey: {
          name: 'Order_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OrderFill',
        foreignKey: {
          name: 'OrderFill_orderId_fkey',
          columns: ['orderId'],
          references: { schema: 'public', table: 'Order', columns: ['id'] },
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
