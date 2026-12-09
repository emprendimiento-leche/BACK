import { ROLES as DB_ROLES, UNIDADES as DB_UNIDADES } from '@leche/db';
import { describe, expect, it } from 'vitest';
import { ROLES, UNIDADES } from '../src/contract/index.ts';

describe('contract alineado con @leche/db', () => {
  it('ROLES y UNIDADES coinciden', () => {
    expect([...ROLES]).toEqual([...DB_ROLES]);
    expect([...UNIDADES]).toEqual([...DB_UNIDADES]);
  });
});
