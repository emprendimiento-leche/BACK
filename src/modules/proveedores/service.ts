import type { ProveedorInput, ProveedorUpdate } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { notFound } from '../../lib/errors.ts';
import { paginar } from '../../lib/page.ts';
import * as repo from './repo.ts';

export async function listar(db: Db, f: Parameters<typeof repo.listar>[1]) {
  return paginar(await repo.listar(db, f), f.limit);
}

export async function obtener(db: Db, id: number) {
  const [fila] = await repo.obtener(db, id);
  if (!fila) throw notFound('Proveedor');
  return fila;
}

export async function crear(db: Db, input: ProveedorInput) {
  const [fila] = await repo.crear(db, {
    nombre: input.nombre,
    documento: input.documento ?? null,
    contacto: input.contacto ?? null,
    telefono: input.telefono ?? null,
    email: input.email ?? null,
    notas: input.notas ?? null,
  });
  return fila;
}

export async function actualizar(db: Db, id: number, input: ProveedorUpdate) {
  const cambios: repo.Cambios = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined) (cambios as Record<string, unknown>)[k] = v;
  }
  const [fila] = await repo.actualizar(db, id, cambios);
  if (!fila) throw notFound('Proveedor');
  return fila;
}
