import { categorias, productoPrecios, productos, usuarios } from '@leche/db';
import { and, asc, desc, eq, getTableColumns, gt, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../../env.ts';
import { buscar } from '../../lib/page.ts';

export type Nuevo = typeof productos.$inferInsert;
export type Cambios = Partial<Omit<Nuevo, 'id' | 'precioVenta'>>;

const columnas = { ...getTableColumns(productos), categoriaNombre: categorias.nombre };

const base = (db: Db) =>
  db
    .select(columnas)
    .from(productos)
    .leftJoin(categorias, eq(categorias.id, productos.categoriaId));

export function listar(
  db: Db,
  f: {
    q?: string | undefined;
    categoriaId?: number | undefined;
    activo?: boolean | undefined;
    cursor?: number | undefined;
    limit: number;
  },
) {
  const where: (SQL | undefined)[] = [
    buscar(f.q, [productos.nombre], [productos.sku, productos.codigoBarras]),
  ];
  if (f.categoriaId) where.push(eq(productos.categoriaId, f.categoriaId));
  if (f.activo !== undefined) where.push(eq(productos.activo, f.activo));
  if (f.cursor) where.push(gt(productos.id, f.cursor));
  return base(db)
    .where(and(...where))
    .orderBy(asc(productos.id))
    .limit(f.limit + 1);
}

export const obtener = (db: Db, id: number) => base(db).where(eq(productos.id, id)).limit(1);

/** Historial de precios con el nombre del usuario, del más reciente al más antiguo. */
export const historial = (db: Db, productoId: number) =>
  db
    .select({
      id: productoPrecios.id,
      precioAnterior: productoPrecios.precioAnterior,
      precioNuevo: productoPrecios.precioNuevo,
      usuarioId: productoPrecios.usuarioId,
      usuarioNombre: usuarios.nombre,
      createdAt: productoPrecios.createdAt,
    })
    .from(productoPrecios)
    .innerJoin(usuarios, eq(usuarios.id, productoPrecios.usuarioId))
    .where(eq(productoPrecios.productoId, productoId))
    .orderBy(desc(productoPrecios.id));

export const actualizar = (db: Db, id: number, cambios: Cambios) =>
  db
    .update(productos)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(productos.id, id))
    .returning({ id: productos.id });

/**
 * Inserta una fila de historial copiando el id del producto que cumpla `donde`.
 * Drizzle exige todas las columnas de la tabla, en su orden.
 */
const registrarPrecio = (
  db: Db,
  donde: SQL | undefined,
  anterior: number | null,
  nuevo: number,
  usuarioId: number,
) =>
  db.insert(productoPrecios).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        productoId: sql<number>`${productos.id}`.as('producto_id'),
        precioAnterior: sql<number | null>`${anterior}`.as('precio_anterior'),
        precioNuevo: sql<number>`${nuevo}`.as('precio_nuevo'),
        usuarioId: sql<number>`${usuarioId}`.as('usuario_id'),
        createdAt: sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ','now')`.as('created_at'),
      })
      .from(productos)
      .where(donde),
  );

/** Crea el producto y su primera entrada de historial en un solo batch. */
export function crear(db: Db, nuevo: Nuevo, usuarioId: number) {
  return db.batch([
    db.insert(productos).values(nuevo).returning({ id: productos.id }),
    registrarPrecio(db, eq(productos.sku, nuevo.sku), null, nuevo.precioVenta, usuarioId),
  ]);
}

/**
 * Cambia el precio y registra el historial de forma atómica. Ambas sentencias se
 * condicionan al precio anterior leído, así una carrera no deja historial huérfano.
 */
export function cambiarPrecio(
  db: Db,
  id: number,
  anterior: number,
  nuevo: number,
  usuarioId: number,
) {
  const igualAnterior = and(eq(productos.id, id), eq(productos.precioVenta, anterior));
  return db.batch([
    registrarPrecio(db, igualAnterior, anterior, nuevo, usuarioId),
    db
      .update(productos)
      .set({ precioVenta: nuevo, updatedAt: new Date().toISOString() })
      .where(igualAnterior)
      .returning({ id: productos.id }),
  ]);
}
