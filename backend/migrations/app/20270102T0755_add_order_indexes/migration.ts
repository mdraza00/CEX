#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/6390cbea4c2bfed3041f8d3ee83419079912e31c86985cfdf39f3e0227493fc7/contract';
import startContract from '../../snapshots/6390cbea4c2bfed3041f8d3ee83419079912e31c86985cfdf39f3e0227493fc7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/984edc9a88b96d557182d5b7fd9d98eea8f8d318b271dc27026b285c04e3fe62/contract';
import endContract from '../../snapshots/984edc9a88b96d557182d5b7fd9d98eea8f8d318b271dc27026b285c04e3fe62/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'order_open_matching_idx_7701b1c6',
        columns: [
          'stockId',
          'side',
          { name: 'price', direction: 'asc' },
          { name: 'id', direction: 'asc' },
        ],
        extras: {
          where: sql`TYPE='limit' AND status IN ('pending','partially_filled') AND price IS NOT NULL`,
        },
      }),
      this.createIndex({
        schema: 'public',
        table: 'Order',
        index: 'sort_by_user_createdAt_idx_36535c62',
        columns: ['userId', { name: 'createdAt', direction: 'desc' }],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OrderFill',
        index: 'sort_by_role_createdAt_idx_2e8e9664',
        columns: ['role', { name: 'createdAt', direction: 'desc' }],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
