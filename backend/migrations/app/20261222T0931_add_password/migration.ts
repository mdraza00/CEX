#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4b5ad93a262dbe78e7c43c27e8230f47063e4cff26fbf7c940be25577d89b4a5/contract';
import startContract from '../../snapshots/4b5ad93a262dbe78e7c43c27e8230f47063e4cff26fbf7c940be25577d89b4a5/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/59630d3962004829d5024f55e71ce21f320ad2b3f954e4cfb331dd755ec90e58/contract';
import endContract from '../../snapshots/59630d3962004829d5024f55e71ce21f320ad2b3f954e4cfb331dd755ec90e58/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'User',
        column: 'password',
        type: 'text',
        temporaryDefault: sql`''`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
