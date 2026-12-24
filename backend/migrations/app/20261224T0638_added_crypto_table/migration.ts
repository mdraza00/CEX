#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/59630d3962004829d5024f55e71ce21f320ad2b3f954e4cfb331dd755ec90e58/contract';
import startContract from '../../snapshots/59630d3962004829d5024f55e71ce21f320ad2b3f954e4cfb331dd755ec90e58/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/a4d849bd03813cc0fbd510de45b9199f58dca68ef9c32c62b5b77fd7b27b41d6/contract';
import endContract from '../../snapshots/a4d849bd03813cc0fbd510de45b9199f58dca68ef9c32c62b5b77fd7b27b41d6/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, primaryKey } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'crypto',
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
