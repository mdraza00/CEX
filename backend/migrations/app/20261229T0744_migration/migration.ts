#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/38846a85aaff6e63c90958c328853375dbc749dd5a0220e40ec5f873482088b3/contract';
import startContract from '../../snapshots/38846a85aaff6e63c90958c328853375dbc749dd5a0220e40ec5f873482088b3/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6390cbea4c2bfed3041f8d3ee83419079912e31c86985cfdf39f3e0227493fc7/contract';
import endContract from '../../snapshots/6390cbea4c2bfed3041f8d3ee83419079912e31c86985cfdf39f3e0227493fc7/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.dropNotNull({ schema: 'public', table: 'Order', column: 'price' })];
  }
}

MigrationCLI.run(import.meta.url, M);
