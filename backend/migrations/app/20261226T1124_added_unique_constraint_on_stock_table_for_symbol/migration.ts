#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/dad666c434612ff8d4ccc0ebb3089ce7860b75de108382e26dbebf250fa9630c/contract';
import startContract from '../../snapshots/dad666c434612ff8d4ccc0ebb3089ce7860b75de108382e26dbebf250fa9630c/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/e92195ba00c6cbec45a878887af2199c75e112819d328e47a260162527fe37c2/contract';
import endContract from '../../snapshots/e92195ba00c6cbec45a878887af2199c75e112819d328e47a260162527fe37c2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addUnique({
        schema: 'public',
        table: 'Stock',
        constraint: 'Stock_symbol_key',
        columns: ['symbol'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
