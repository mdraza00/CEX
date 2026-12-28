#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/805272d1f1b76239a2ac9bbd88dea982c599ea979a71b49353cce5acc7fb8a70/contract';
import endContract from '../../snapshots/805272d1f1b76239a2ac9bbd88dea982c599ea979a71b49353cce5acc7fb8a70/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e92195ba00c6cbec45a878887af2199c75e112819d328e47a260162527fe37c2/contract';
import startContract from '../../snapshots/e92195ba00c6cbec45a878887af2199c75e112819d328e47a260162527fe37c2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Stock',
        column: col('decimals', 'int4', {
          notNull: true,
          default: lit(8),
          codecRef: { codecId: 'pg/int4@1' },
        }),
      }),
      this.alterColumnType({
        schema: 'public',
        table: 'Holding',
        column: 'quantity',
        type: 'numeric',
      }),
      this.alterColumnType({ schema: 'public', table: 'Wallet', column: 'balance', type: 'int4' }),
      this.setDefault({
        schema: 'public',
        table: 'Wallet',
        column: col('balance', 'int4', { default: lit(0), codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Holding',
        constraint: 'holding_quantity_non_negative_0c3c802b',
        expression: sql`quantity>=0`,
      }),
      this.addUnique({
        schema: 'public',
        table: 'Holding',
        constraint: 'Holding_walletId_stockId_key',
        columns: ['walletId', 'stockId'],
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Wallet',
        constraint: 'wallet_balance_non_negative_f70191a8',
        expression: sql`balance >= 0`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
