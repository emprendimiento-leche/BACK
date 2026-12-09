import type { Db } from '../../env.ts';
import * as repo from './repo.ts';

export async function obtener(db: Db): Promise<Record<string, string>> {
  const filas = await repo.listar(db);
  return Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
}
