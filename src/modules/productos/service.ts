import { productos } from '@leche/db';
import { eq } from 'drizzle-orm';
import {
  type ProductoCreate,
  type ProductoUpdate,
  stockMinimoCoherente,
} from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { paginar } from '../../lib/page.ts';
import * as repo from './repo.ts';

export async function listar(db: Db, f: Parameters<typeof repo.listar>[1]) {
  return paginar(await repo.listar(db, f), f.limit);
}

export async function obtener(db: Db, id: number) {
  const [fila] = await repo.obtener(db, id);
  if (!fila) throw notFound('Producto');
  return fila;
}

export async function crear(db: Db, input: ProductoCreate, user: AuthUser) {
  const { precioVenta, sku, nombre, unidad } = input;
  await repo.crear(
    db,
    {
      sku,
      nombre,
      unidad,
      precioVenta,
      codigoBarras: input.codigoBarras ?? null,
      categoriaId: input.categoriaId ?? null,
      stockMinimo: input.stockMinimo ?? 0,
      perecible: input.perecible ?? true,
    },
    user.id,
  );
  const [fila] = await db
    .select({ id: productos.id })
    .from(productos)
    .where(eq(productos.sku, sku));
  if (!fila) throw new AppError('INTERNAL_ERROR', 'No se pudo crear el producto', 500);
  return obtener(db, fila.id);
}

export async function actualizar(db: Db, id: number, input: ProductoUpdate) {
  const cambios: repo.Cambios = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined) (cambios as Record<string, unknown>)[k] = v;
  }
  if (cambios.stockMinimo !== undefined || cambios.unidad !== undefined) {
    // El esquema solo cruza ambos campos si llegan juntos; aquí se completa con lo guardado.
    const actual = await obtener(db, id);
    const unidad = cambios.unidad ?? actual.unidad;
    const minimo = cambios.stockMinimo ?? actual.stockMinimo;
    if (!stockMinimoCoherente(minimo, unidad)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'El stock mínimo no es coherente con la unidad (en unidades, múltiplos de 1000)',
        400,
      );
    }
  }
  const filas = await repo.actualizar(db, id, cambios);
  if (filas.length === 0) throw notFound('Producto');
  return obtener(db, id);
}

export async function cambiarPrecio(db: Db, id: number, precioVenta: number, user: AuthUser) {
  const actual = await obtener(db, id);
  if (actual.precioVenta === precioVenta) return actual; // sin cambio: no hay historial
  const [, actualizado] = await repo.cambiarPrecio(
    db,
    id,
    actual.precioVenta,
    precioVenta,
    user.id,
  );
  if (actualizado.length === 0) {
    throw new AppError('CONFLICT', 'El precio cambió mientras se guardaba; reintenta', 409);
  }
  return obtener(db, id);
}

export async function historial(db: Db, id: number) {
  await obtener(db, id);
  return repo.historial(db, id);
}
