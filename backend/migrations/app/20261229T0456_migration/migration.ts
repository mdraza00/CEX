#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/38846a85aaff6e63c90958c328853375dbc749dd5a0220e40ec5f873482088b3/contract';
import endContract from '../../snapshots/38846a85aaff6e63c90958c328853375dbc749dd5a0220e40ec5f873482088b3/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9a8e90d0efeb22e57bdfd1bb76acba0db168eaf22732e512f0e1212d4235d2e3/contract';
import startContract from '../../snapshots/9a8e90d0efeb22e57bdfd1bb76acba0db168eaf22732e512f0e1212d4235d2e3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_status_check_3760ebd9',
      }),
      this.setDefault({
        schema: 'public',
        table: 'Holding',
        column: col('lockedQuantity', 'numeric', {
          default: lit('0'),
          codecRef: { codecId: 'pg/unboundedint@1' },
        }),
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'OrderFill',
        column: 'feeAsset',
        type: 'text',
        temporaryDefault: sql`''`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Holding',
        constraint: 'locked_quantity_non_negative_e4aba650',
        expression: sql`"lockedQuantity">=0`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_status_check_dd2f78f4',
        expression: sql`"status" IN ('pending', 'partially_filled', 'filled', 'cancelled')`,
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'Wallet',
        constraint: 'wallet_locked_balance_non_negative_f57fbaf0',
        expression: sql`"lockedBalance" >= 0`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
