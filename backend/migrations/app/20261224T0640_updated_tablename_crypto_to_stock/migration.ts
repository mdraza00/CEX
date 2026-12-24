#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/a4d849bd03813cc0fbd510de45b9199f58dca68ef9c32c62b5b77fd7b27b41d6/contract';
import startContract from '../../snapshots/a4d849bd03813cc0fbd510de45b9199f58dca68ef9c32c62b5b77fd7b27b41d6/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/dc1a41d45fe36619b6749209c1199daa2221d3eb44b0a30699d054833b804a05/contract';
import endContract from '../../snapshots/dc1a41d45fe36619b6749209c1199daa2221d3eb44b0a30699d054833b804a05/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropTable({ schema: 'public', table: 'crypto' }),
      this.createTable({
        schema: 'public',
        table: 'Stock',
        columns: [
          col('icon', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('price', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('symbol', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
