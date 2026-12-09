import type { CategoriaInput, CategoriaUpdate } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { notFound } from '../../lib/errors.ts';
import { paginar } from '../../lib/page.ts';
import * as repo from './repo.ts';

type Filtros = Parameters<typeof repo.listar>[1];

export async function listar(db: Db, f: Filtros) {
  return paginar(await repo.listar(db, f), f.limit);
}

export async function crear(db: Db, input: CategoriaInput) {
  const [fila] = await repo.crear(db, input.nombre);
  return fila;
}

export async function actualizar(db: Db, id: number, input: CategoriaUpdate) {
  const cambios: repo.Cambios = {};
  if (input.nombre !== undefined) cambios.nombre = input.nombre;
  if (input.activo !== undefined) cambios.activo = input.activo;
  const [fila] = Object.keys(cambios).length
    ? await repo.actualizar(db, id, cambios)
    : await repo.obtener(db, id);
  if (!fila) throw notFound('Categoría');
  return fila;
}
