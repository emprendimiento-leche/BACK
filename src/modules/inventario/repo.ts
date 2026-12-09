import { lotes, movimientosInventario, productos } from '@leche/db';
import { and, asc, eq, gt, gte, lt, lte, type SQL, sql } from 'drizzle-orm';
import { ESTADOS_ABIERTOS, ESTADOS_COMPROMETEN_STOCK } from '../../contract/index.ts';
import type { Db } from '../../env.ts';

export type FilaStock = {
  id: number;
  sku: string;
  nombre: string;
  unidad: 'litro' | 'unidad';
  activo: number;
  stockMinimo: number;
  fisico: number;
  vencido: number;
  valorizado: number;
  proximoVencimiento: string | null;
  comprometido: number;
  porRegularizar: number;
};

/**
 * Stock por producto en UNA consulta con agregados. `hoy` = día de Lima (YYYY-MM-DD).
 * Físico = lotes no vencidos (sin fecha o con fecha >= hoy). El valorizado redondea por lote:
 * (cantidad × costo + 500) / 1000 en enteros equivale a Math.round.
 */
export function stock(db: Db, hoy: string, incluirInactivos: boolean): Promise<FilaStock[]> {
  const noVencido = sql`(l.fecha_vencimiento IS NULL OR l.fecha_vencimiento >= ${hoy})`;
  const comprometen = sql.join(
    ESTADOS_COMPROMETEN_STOCK.map((e) => sql`${e}`),
    sql`, `,
  );
  return db.all<FilaStock>(sql`
    SELECT p.id, p.sku, p.nombre, p.unidad, p.activo, p.stock_minimo AS stockMinimo,
      COALESCE(SUM(CASE WHEN ${noVencido} THEN l.cantidad_actual END), 0) AS fisico,
      COALESCE(SUM(CASE WHEN l.fecha_vencimiento < ${hoy} THEN l.cantidad_actual END), 0) AS vencido,
      COALESCE(SUM(CASE WHEN ${noVencido}
        THEN (l.cantidad_actual * l.costo_unitario + 500) / 1000 END), 0) AS valorizado,
      MIN(CASE WHEN l.fecha_vencimiento >= ${hoy} THEN l.fecha_vencimiento END) AS proximoVencimiento,
      COALESCE((SELECT SUM(pi.cantidad) FROM pedido_items pi JOIN pedidos pe ON pe.id = pi.pedido_id
        WHERE pi.producto_id = p.id AND pe.estado IN (${comprometen})), 0) AS comprometido,
      COALESCE((SELECT SUM(pi.cantidad_sin_lote) FROM pedido_items pi
        WHERE pi.producto_id = p.id AND pi.cantidad_sin_lote > 0), 0) AS porRegularizar
    FROM productos p
    LEFT JOIN lotes l ON l.producto_id = p.id AND l.cantidad_actual > 0
    WHERE ${incluirInactivos ? sql`1 = 1` : sql`p.activo = 1`}
    GROUP BY p.id
    ORDER BY p.nombre, p.id`);
}

/**
 * Por producto activo: lo encargado en pedidos abiertos (con fecha_compromiso <= `hasta` o sin
 * fecha, si se da `hasta`), el nº de pedidos, lo vendido sin lote (por regularizar) y el físico
 * no vencido. Una consulta; entra el producto que tenga encargos o por regularizar.
 */
export function porPedir(db: Db, hoy: string, hasta: string | undefined): Promise<FilaPorPedir[]> {
  const abiertos = sql.join(
    ESTADOS_ABIERTOS.map((e) => sql`${e}`),
    sql`, `,
  );
  const filtroFecha = hasta
    ? sql`AND (pe.fecha_compromiso IS NULL OR pe.fecha_compromiso <= ${hasta})`
    : sql``;
  return db.all<FilaPorPedir>(sql`
    SELECT p.id AS productoId, p.sku, p.nombre, p.unidad,
      COALESCE(e.encargado, 0) AS encargado, COALESCE(e.pedidos, 0) AS pedidos,
      COALESCE(r.por_regularizar, 0) AS porRegularizar,
      COALESCE((SELECT SUM(l.cantidad_actual) FROM lotes l
        WHERE l.producto_id = p.id
          AND (l.fecha_vencimiento IS NULL OR l.fecha_vencimiento >= ${hoy})), 0) AS fisico
    FROM productos p
    LEFT JOIN (SELECT pi.producto_id, SUM(pi.cantidad) AS encargado, COUNT(DISTINCT pe.id) AS pedidos
      FROM pedido_items pi JOIN pedidos pe ON pe.id = pi.pedido_id
      WHERE pe.estado IN (${abiertos}) ${filtroFecha}
      GROUP BY pi.producto_id) e ON e.producto_id = p.id
    LEFT JOIN (SELECT producto_id, SUM(cantidad_sin_lote) AS por_regularizar
      FROM pedido_items WHERE cantidad_sin_lote > 0 GROUP BY producto_id) r ON r.producto_id = p.id
    WHERE p.activo = 1 AND (e.producto_id IS NOT NULL OR r.producto_id IS NOT NULL)`);
}

export type FilaPorPedir = {
  productoId: number;
  sku: string;
  nombre: string;
  unidad: 'litro' | 'unidad';
  encargado: number;
  pedidos: number;
  porRegularizar: number;
  fisico: number;
};

const columnasLote = {
  id: lotes.id,
  productoId: lotes.productoId,
  sku: productos.sku,
  productoNombre: productos.nombre,
  unidad: productos.unidad,
  codigoLote: lotes.codigoLote,
  fechaVencimiento: lotes.fechaVencimiento,
  cantidadInicial: lotes.cantidadInicial,
  cantidadActual: lotes.cantidadActual,
  costoUnitario: lotes.costoUnitario,
  compraItemId: lotes.compraItemId,
  createdAt: lotes.createdAt,
};

const baseLotes = (db: Db) =>
  db.select(columnasLote).from(lotes).innerJoin(productos, eq(productos.id, lotes.productoId));

/** `limite` = hoy + N días (por vencer: entre hoy y limite, ambos incluidos). */
export function listarLotes(
  db: Db,
  f: {
    productoId?: number | undefined;
    estado?: 'vigente' | 'por_vencer' | 'vencido' | undefined;
    conStock: boolean;
  },
  hoy: string,
  limite: string,
) {
  const where: (SQL | undefined)[] = [];
  if (f.productoId) where.push(eq(lotes.productoId, f.productoId));
  if (f.conStock) where.push(gt(lotes.cantidadActual, 0));
  if (f.estado === 'vencido') where.push(lt(lotes.fechaVencimiento, hoy));
  if (f.estado === 'por_vencer') {
    where.push(gte(lotes.fechaVencimiento, hoy), lte(lotes.fechaVencimiento, limite));
  }
  if (f.estado === 'vigente') {
    where.push(sql`(${lotes.fechaVencimiento} IS NULL OR ${lotes.fechaVencimiento} > ${limite})`);
  }
  return baseLotes(db)
    .where(and(...where))
    .orderBy(sql`${lotes.fechaVencimiento} IS NULL`, asc(lotes.fechaVencimiento), asc(lotes.id))
    .limit(500);
}

export const obtenerLote = (db: Db, id: number) => baseLotes(db).where(eq(lotes.id, id)).limit(1);

export type Kardex = {
  id: number;
  fecha: string;
  tipo: string;
  cantidad: number;
  costoUnitario: number;
  saldo: number;
  loteId: number;
  codigoLote: string;
  usuarioNombre: string;
  referenciaTipo: string;
  referenciaId: number | null;
  motivo: string | null;
};

/**
 * Movimientos del producto, del más reciente al más antiguo, con saldo acumulado.
 * La ventana corre sobre todo el historial (por id) y el cursor se aplica después.
 */
export function kardex(
  db: Db,
  productoId: number,
  cursor: number | undefined,
  limit: number,
): Promise<Kardex[]> {
  return db.all<Kardex>(sql`
    SELECT * FROM (
      SELECT m.id, m.created_at AS fecha, m.tipo, m.cantidad, m.costo_unitario AS costoUnitario,
        SUM(m.cantidad) OVER (ORDER BY m.id) AS saldo,
        m.lote_id AS loteId, l.codigo_lote AS codigoLote, u.nombre AS usuarioNombre,
        m.referencia_tipo AS referenciaTipo, m.referencia_id AS referenciaId, m.motivo
      FROM movimientos_inventario m
      JOIN lotes l ON l.id = m.lote_id
      JOIN usuarios u ON u.id = m.usuario_id
      WHERE m.producto_id = ${productoId}
    )
    ${cursor ? sql`WHERE id < ${cursor}` : sql``}
    ORDER BY id DESC
    LIMIT ${limit + 1}`);
}

type Lote = Pick<typeof lotes.$inferSelect, 'id' | 'productoId' | 'costoUnitario'>;
type Ajuste = { motivo: string; usuarioId: number; tipo: 'merma' | 'ajuste' };

/**
 * Mueve el stock de un lote existente (`delta` con signo): descuenta/suma y registra el
 * movimiento en un batch. Si el CHECK de lotes falla (queda <0 o > inicial), el batch
 * entero se revierte y el error se mapea en `conflictFromDb`.
 */
export function moverLote(db: Db, lote: Lote, delta: number, a: Ajuste) {
  return db.batch([
    db
      .update(lotes)
      .set({
        cantidadActual: sql`${lotes.cantidadActual} + ${delta}`,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(lotes.id, lote.id)),
    db
      .insert(movimientosInventario)
      .values({
        productoId: lote.productoId,
        loteId: lote.id,
        tipo: a.tipo,
        cantidad: delta,
        costoUnitario: lote.costoUnitario,
        referenciaTipo: 'manual',
        motivo: a.motivo,
        usuarioId: a.usuarioId,
      })
      .returning({ id: movimientosInventario.id, loteId: movimientosInventario.loteId }),
  ]);
}

/** Ajuste positivo sin lote: crea el lote y su movimiento; el id se encadena con last_insert_rowid(). */
export function crearLoteAjuste(
  db: Db,
  l: {
    productoId: number;
    codigoLote: string;
    fechaVencimiento: string | null;
    cantidad: number;
    costoUnitario: number;
    motivo: string;
    usuarioId: number;
  },
) {
  return db.batch([
    db
      .insert(lotes)
      .values({
        productoId: l.productoId,
        codigoLote: l.codigoLote,
        fechaVencimiento: l.fechaVencimiento,
        cantidadInicial: l.cantidad,
        cantidadActual: l.cantidad,
        costoUnitario: l.costoUnitario,
      })
      .returning({ id: lotes.id }),
    // Inmediatamente después del INSERT del lote, last_insert_rowid() es ese lote.
    db
      .insert(movimientosInventario)
      .values({
        productoId: l.productoId,
        loteId: sql`last_insert_rowid()`,
        tipo: 'ajuste',
        cantidad: l.cantidad,
        costoUnitario: l.costoUnitario,
        referenciaTipo: 'manual',
        motivo: l.motivo,
        usuarioId: l.usuarioId,
      })
      .returning({ id: movimientosInventario.id, loteId: movimientosInventario.loteId }),
  ]);
}
