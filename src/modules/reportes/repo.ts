import { type SQL, sql } from 'drizzle-orm';
import { type Agrupacion, ESTADOS_ABIERTOS } from '../../contract/index.ts';
import type { Db } from '../../env.ts';

/** `db.all` con tipo de retorno explícito (evita inferir tipos internos de drizzle en los .d.ts). */
const todas = <T>(db: Db, consulta: SQL): Promise<T[]> => db.all<T>(consulta);

/** Expresión SQL (de un conjunto cerrado, nunca de la entrada) del período en Lima. */
export function clave(agrupar: Agrupacion, columna: string): SQL {
  const dia = `date(${columna}, '-5 hours')`;
  if (agrupar === 'dia') return sql.raw(dia);
  if (agrupar === 'mes') return sql.raw(`strftime('%Y-%m-01', ${dia})`);
  return sql.raw(`date(${dia}, '-6 days', 'weekday 1')`); // lunes de la semana
}

/** Costo de un pedido item-lote: round(cantidad × costo / 1000) en enteros. */
const COSTO_LOTE = sql.raw('((pil.cantidad * pil.costo_unitario + 500) / 1000)');

const VENDIDO = sql`p.estado IN ('entregado', 'retirado')`;

export type FilaVentas = {
  periodo: string;
  tipo: string;
  pedidos: number;
  ventas: number;
  descuentos: number;
  envios: number;
};

/** Ventas por período y tipo de entrega. Rango sobre finalizado_at (usa el índice). */
export function ventas(db: Db, agrupar: Agrupacion, desdeUtc: string, hastaUtc: string) {
  return todas<FilaVentas>(
    db,
    sql`
    SELECT ${clave(agrupar, 'p.finalizado_at')} AS periodo, p.tipo_entrega AS tipo,
      COUNT(*) AS pedidos, SUM(p.total) AS ventas,
      SUM(p.descuento) AS descuentos, SUM(p.costo_envio) AS envios
    FROM pedidos p
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeUtc} AND p.finalizado_at < ${hastaUtc}
    GROUP BY periodo, p.tipo_entrega`,
  );
}

export function costoPorPeriodo(db: Db, agrupar: Agrupacion, desdeUtc: string, hastaUtc: string) {
  return todas<{ periodo: string; costo: number }>(
    db,
    sql`
    SELECT ${clave(agrupar, 'p.finalizado_at')} AS periodo, SUM(${COSTO_LOTE}) AS costo
    FROM pedidos p
    JOIN pedido_items pi ON pi.pedido_id = p.id
    JOIN pedido_item_lotes pil ON pil.pedido_item_id = pi.id
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeUtc} AND p.finalizado_at < ${hastaUtc}
    GROUP BY periodo`,
  );
}

export type FilaProducto = {
  productoId: number;
  nombre: string;
  unidad: string;
  cantidad: number;
  ingreso: number;
};

export function productos(db: Db, desdeUtc: string, hastaUtc: string) {
  return todas<FilaProducto>(
    db,
    sql`
    SELECT pi.producto_id AS productoId, pr.nombre AS nombre, pr.unidad AS unidad,
      SUM(pi.cantidad) AS cantidad, SUM(pi.subtotal) AS ingreso
    FROM pedidos p
    JOIN pedido_items pi ON pi.pedido_id = p.id
    JOIN productos pr ON pr.id = pi.producto_id
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeUtc} AND p.finalizado_at < ${hastaUtc}
    GROUP BY pi.producto_id
    ORDER BY ingreso DESC, pr.nombre`,
  );
}

export type FilaSerieProducto = {
  periodo: string;
  productoId: number;
  nombre: string;
  unidad: string;
  cantidad: number;
};

/** Cantidad vendida por período y producto (incluye productos inactivos con ventas). */
export function serieProductos(db: Db, agrupar: Agrupacion, desdeUtc: string, hastaUtc: string) {
  return todas<FilaSerieProducto>(
    db,
    sql`
    SELECT ${clave(agrupar, 'p.finalizado_at')} AS periodo, pi.producto_id AS productoId,
      pr.nombre AS nombre, pr.unidad AS unidad, SUM(pi.cantidad) AS cantidad
    FROM pedidos p
    JOIN pedido_items pi ON pi.pedido_id = p.id
    JOIN productos pr ON pr.id = pi.producto_id
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeUtc} AND p.finalizado_at < ${hastaUtc}
    GROUP BY periodo, pi.producto_id`,
  );
}

export function costoPorProducto(db: Db, desdeUtc: string, hastaUtc: string) {
  return todas<{ productoId: number; costo: number }>(
    db,
    sql`
    SELECT pi.producto_id AS productoId, SUM(${COSTO_LOTE}) AS costo
    FROM pedidos p
    JOIN pedido_items pi ON pi.pedido_id = p.id
    JOIN pedido_item_lotes pil ON pil.pedido_item_id = pi.id
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeUtc} AND p.finalizado_at < ${hastaUtc}
    GROUP BY pi.producto_id`,
  );
}

/** Caja: pagos menos devoluciones no anulados, por período y método. */
export function cobros(db: Db, agrupar: Agrupacion, desdeUtc: string, hastaUtc: string) {
  return todas<{ periodo: string; metodo: string; cobrado: number; devuelto: number }>(
    db,
    sql`
    SELECT ${clave(agrupar, 'created_at')} AS periodo, metodo,
      SUM(CASE WHEN tipo = 'pago' THEN monto ELSE 0 END) AS cobrado,
      SUM(CASE WHEN tipo = 'devolucion' THEN monto ELSE 0 END) AS devuelto
    FROM pagos
    WHERE anulado = 0 AND created_at >= ${desdeUtc} AND created_at < ${hastaUtc}
    GROUP BY periodo, metodo`,
  );
}

export function pedidosPorEstadoTipo(db: Db, desdeUtc: string, hastaUtc: string) {
  return todas<{ estado: string; tipo: string; n: number }>(
    db,
    sql`
    SELECT estado, tipo_entrega AS tipo, COUNT(*) AS n
    FROM pedidos WHERE created_at >= ${desdeUtc} AND created_at < ${hastaUtc}
    GROUP BY estado, tipo_entrega`,
  );
}

/** Tiempos (horas) por tipo de entrega, a partir de pedido_eventos de los pedidos creados en el rango. */
export function tiempos(db: Db, desdeUtc: string, hastaUtc: string) {
  return todas<{
    tipo: string;
    entregados: number;
    creacionAEntrega: number | null;
    confirmadoAEntrega: number | null;
  }>(
    db,
    sql`
    SELECT tipo, COUNT(fin) AS entregados,
      AVG(CASE WHEN ini IS NOT NULL AND fin IS NOT NULL
        THEN (julianday(fin) - julianday(ini)) * 24 END) AS creacionAEntrega,
      AVG(CASE WHEN conf IS NOT NULL AND fin IS NOT NULL
        THEN (julianday(fin) - julianday(conf)) * 24 END) AS confirmadoAEntrega
    FROM (
      SELECT p.tipo_entrega AS tipo,
        MIN(CASE WHEN e.estado_anterior IS NULL THEN e.created_at END) AS ini,
        MIN(CASE WHEN e.estado_nuevo = 'confirmado' THEN e.created_at END) AS conf,
        MIN(CASE WHEN e.estado_nuevo IN ('entregado', 'retirado') THEN e.created_at END) AS fin
      FROM pedidos p JOIN pedido_eventos e ON e.pedido_id = p.id
      WHERE p.created_at >= ${desdeUtc} AND p.created_at < ${hastaUtc}
      GROUP BY p.id)
    GROUP BY tipo`,
  );
}

/** Ventana doble: la misma consulta para el período actual y el anterior (corte = inicio del actual). */
const enActual = (col: string, corte: string) => sql`${sql.raw(col)} >= ${corte}`;

export type FilaVentana = {
  ventas: number;
  pedidos: number;
  ventasAnt: number;
  pedidosAnt: number;
};

export async function resumenVentas(
  db: Db,
  desdeAntUtc: string,
  corteUtc: string,
  hastaUtc: string,
) {
  const [f] = await db.all<FilaVentana>(sql`
    SELECT
      COALESCE(SUM(CASE WHEN ${enActual('p.finalizado_at', corteUtc)} THEN p.total END), 0) AS ventas,
      COALESCE(SUM(CASE WHEN ${enActual('p.finalizado_at', corteUtc)} THEN 1 END), 0) AS pedidos,
      COALESCE(SUM(CASE WHEN NOT ${enActual('p.finalizado_at', corteUtc)} THEN p.total END), 0) AS ventasAnt,
      COALESCE(SUM(CASE WHEN NOT ${enActual('p.finalizado_at', corteUtc)} THEN 1 END), 0) AS pedidosAnt
    FROM pedidos p
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeAntUtc} AND p.finalizado_at < ${hastaUtc}`);
  return f ?? { ventas: 0, pedidos: 0, ventasAnt: 0, pedidosAnt: 0 };
}

export async function resumenCobrado(
  db: Db,
  desdeAntUtc: string,
  corteUtc: string,
  hastaUtc: string,
) {
  const [f] = await db.all<{ actual: number; anterior: number }>(sql`
    SELECT
      COALESCE(SUM(CASE WHEN ${enActual('created_at', corteUtc)}
        THEN CASE tipo WHEN 'pago' THEN monto ELSE -monto END END), 0) AS actual,
      COALESCE(SUM(CASE WHEN NOT ${enActual('created_at', corteUtc)}
        THEN CASE tipo WHEN 'pago' THEN monto ELSE -monto END END), 0) AS anterior
    FROM pagos
    WHERE anulado = 0 AND created_at >= ${desdeAntUtc} AND created_at < ${hastaUtc}`);
  return f ?? { actual: 0, anterior: 0 };
}

export function resumenUnidades(db: Db, desdeAntUtc: string, corteUtc: string, hastaUtc: string) {
  return todas<{
    productoId: number;
    nombre: string;
    unidad: string;
    actual: number;
    anterior: number;
  }>(
    db,
    sql`
    SELECT pi.producto_id AS productoId, pr.nombre AS nombre, pr.unidad AS unidad,
      COALESCE(SUM(CASE WHEN ${enActual('p.finalizado_at', corteUtc)} THEN pi.cantidad END), 0) AS actual,
      COALESCE(SUM(CASE WHEN NOT ${enActual('p.finalizado_at', corteUtc)} THEN pi.cantidad END), 0) AS anterior
    FROM pedidos p
    JOIN pedido_items pi ON pi.pedido_id = p.id
    JOIN productos pr ON pr.id = pi.producto_id
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeAntUtc} AND p.finalizado_at < ${hastaUtc}
    GROUP BY pi.producto_id
    ORDER BY actual DESC, pr.nombre`,
  );
}

export async function resumenCosto(
  db: Db,
  desdeAntUtc: string,
  corteUtc: string,
  hastaUtc: string,
) {
  const [f] = await db.all<{ actual: number; anterior: number }>(sql`
    SELECT
      COALESCE(SUM(CASE WHEN ${enActual('p.finalizado_at', corteUtc)} THEN ${COSTO_LOTE} END), 0) AS actual,
      COALESCE(SUM(CASE WHEN NOT ${enActual('p.finalizado_at', corteUtc)} THEN ${COSTO_LOTE} END), 0) AS anterior
    FROM pedidos p
    JOIN pedido_items pi ON pi.pedido_id = p.id
    JOIN pedido_item_lotes pil ON pil.pedido_item_id = pi.id
    WHERE ${VENDIDO} AND p.finalizado_at >= ${desdeAntUtc} AND p.finalizado_at < ${hastaUtc}`);
  return f ?? { actual: 0, anterior: 0 };
}

/**
 * Importe vendido sin lote asignado (parte proporcional del subtotal del item) en el período
 * actual: su costo está incompleto hasta que una compra lo regularice.
 */
export async function ventasSinCosto(db: Db, corteUtc: string, hastaUtc: string) {
  const [f] = await db.all<{ total: number }>(sql`
    SELECT COALESCE(SUM((pi.subtotal * pi.cantidad_sin_lote + pi.cantidad / 2) / pi.cantidad), 0) AS total
    FROM pedido_items pi JOIN pedidos p ON p.id = pi.pedido_id
    WHERE pi.cantidad_sin_lote > 0 AND ${VENDIDO}
      AND p.finalizado_at >= ${corteUtc} AND p.finalizado_at < ${hastaUtc}`);
  return f?.total ?? 0;
}

export async function porCobrar(db: Db) {
  const [f] = await db.all<{ total: number }>(sql`
    SELECT COALESCE(SUM(total - total_pagado), 0) AS total
    FROM pedidos WHERE estado <> 'cancelado'`);
  return f?.total ?? 0;
}

export function abiertosPorEstado(db: Db) {
  const cerrados = sql.join(
    ['entregado', 'retirado', 'cancelado'].map((e) => sql`${e}`),
    sql`, `,
  );
  return todas<{ estado: string; n: number }>(
    db,
    sql`
    SELECT estado, COUNT(*) AS n FROM pedidos WHERE estado NOT IN (${cerrados}) GROUP BY estado`,
  );
}

export async function lotesEnAlerta(db: Db, hoy: string, limite: string) {
  const [f] = await db.all<{ vencidos: number; porVencer: number }>(sql`
    SELECT
      COALESCE(SUM(CASE WHEN fecha_vencimiento < ${hoy} THEN 1 END), 0) AS vencidos,
      COALESCE(SUM(CASE WHEN fecha_vencimiento >= ${hoy} AND fecha_vencimiento <= ${limite} THEN 1 END), 0) AS porVencer
    FROM lotes WHERE cantidad_actual > 0 AND fecha_vencimiento IS NOT NULL AND fecha_vencimiento <= ${limite}`);
  return f ?? { vencidos: 0, porVencer: 0 };
}

export function mermas(db: Db, desdeUtc: string, hastaUtc: string) {
  return todas<{
    productoId: number;
    nombre: string;
    unidad: string;
    motivo: string;
    cantidad: number;
    valor: number;
  }>(
    db,
    sql`
    SELECT m.producto_id AS productoId, pr.nombre AS nombre, pr.unidad AS unidad,
      COALESCE(m.motivo, '') AS motivo, SUM(-m.cantidad) AS cantidad,
      SUM((-m.cantidad * m.costo_unitario + 500) / 1000) AS valor
    FROM movimientos_inventario m JOIN productos pr ON pr.id = m.producto_id
    WHERE m.tipo = 'merma' AND m.created_at >= ${desdeUtc} AND m.created_at < ${hastaUtc}
    GROUP BY m.producto_id, COALESCE(m.motivo, '')
    ORDER BY valor DESC, pr.nombre`,
  );
}

export function ajustes(db: Db, desdeUtc: string, hastaUtc: string) {
  return todas<{
    productoId: number;
    nombre: string;
    unidad: string;
    cantidad: number;
    valor: number;
  }>(
    db,
    sql`
    SELECT m.producto_id AS productoId, pr.nombre AS nombre, pr.unidad AS unidad,
      SUM(m.cantidad) AS cantidad,
      SUM(CASE WHEN m.cantidad > 0 THEN 1 ELSE -1 END * ((ABS(m.cantidad) * m.costo_unitario + 500) / 1000)) AS valor
    FROM movimientos_inventario m JOIN productos pr ON pr.id = m.producto_id
    WHERE m.tipo = 'ajuste' AND m.created_at >= ${desdeUtc} AND m.created_at < ${hastaUtc}
    GROUP BY m.producto_id
    ORDER BY pr.nombre`,
  );
}

export function comprasPorProveedor(db: Db, desde: string, hasta: string) {
  return todas<{ proveedorId: number; nombre: string; compras: number; total: number }>(
    db,
    sql`
    SELECT c.proveedor_id AS proveedorId, pv.nombre AS nombre, COUNT(*) AS compras, SUM(c.total) AS total
    FROM compras c JOIN proveedores pv ON pv.id = c.proveedor_id
    WHERE c.estado = 'registrada' AND c.fecha >= ${desde} AND c.fecha <= ${hasta}
    GROUP BY c.proveedor_id
    ORDER BY total DESC, pv.nombre`,
  );
}

export function comprasPorProducto(db: Db, desde: string, hasta: string) {
  return todas<{
    proveedorId: number;
    productoId: number;
    nombre: string;
    unidad: string;
    cantidad: number;
    importe: number;
  }>(
    db,
    sql`
    SELECT c.proveedor_id AS proveedorId, ci.producto_id AS productoId, pr.nombre AS nombre,
      pr.unidad AS unidad, SUM(ci.cantidad) AS cantidad, SUM(ci.subtotal) AS importe
    FROM compras c
    JOIN compra_items ci ON ci.compra_id = c.id
    JOIN productos pr ON pr.id = ci.producto_id
    WHERE c.estado = 'registrada' AND c.fecha >= ${desde} AND c.fecha <= ${hasta}
    GROUP BY c.proveedor_id, ci.producto_id
    ORDER BY pr.nombre`,
  );
}

export { ESTADOS_ABIERTOS };
