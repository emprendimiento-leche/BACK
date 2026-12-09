import {
  clienteDirecciones,
  clientes,
  lotes,
  movimientosInventario,
  pedidoEventos,
  pedidoItemLotes,
  pedidoItems,
  pedidos,
  usuarios,
} from '@leche/db';
import { and, asc, eq, type SQL, sql } from 'drizzle-orm';
import { ESTADOS_COMPROMETEN_STOCK, ESTADOS_FINALES, estadoPago } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { marcaUnica } from '../../lib/marca.ts';
import { type PagoNuevo, pagoSi } from '../pagos/repo.ts';
import type { Asignacion } from './fefo.ts';

const ahora = sql`strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
const lista = (xs: readonly string[]) =>
  sql.join(
    xs.map((x) => sql`${x}`),
    sql`, `,
  );
const k = <T>(v: T, alias: string) => sql<T>`${v}`.as(alias);

export type ItemCalculado = {
  productoId: number;
  nombreProducto: string;
  unidad: string;
  cantidad: number;
  precioUnitario: number;
  descuento: number;
  subtotal: number;
};

export type Cabecera = {
  clienteId: number;
  tipoEntrega: 'despacho' | 'retiro';
  direccionEntrega: string | null;
  subtotal: number;
  descuento: number;
  costoEnvio: number;
  total: number;
  fechaCompromiso: string | null;
  notas: string | null;
};

export type DireccionNueva = { direccion: string; distrito: string | null };

// ---------- consultas de lectura ----------

type FilaTarjeta = {
  id: number;
  tipo: 'despacho' | 'retiro' | 'mostrador';
  estado: (typeof ESTADOS_FINALES)[number] | string;
  estadoPago: string;
  totalPagado: number;
  clienteId: number | null;
  clienteNombre: string | null;
  clienteTelefono: string | null;
  token: string;
  total: number;
  fechaCompromiso: string | null;
  createdAt: string;
  items: string; // JSON: [{ n, u, c }]
};

const COLUMNAS_TARJETA = sql`p.id, p.tipo_entrega AS tipo, p.estado, p.estado_pago AS estadoPago,
  p.total_pagado AS totalPagado, p.cliente_id AS clienteId, c.nombre AS clienteNombre, c.telefono AS clienteTelefono,
  p.token_seguimiento AS token, p.total, p.fecha_compromiso AS fechaCompromiso, p.created_at AS createdAt,
  (SELECT json_group_array(json_object('n', n, 'u', u, 'c', c))
     FROM (SELECT nombre_producto AS n, unidad AS u, cantidad AS c
           FROM pedido_items WHERE pedido_id = p.id ORDER BY id)) AS items
  FROM pedidos p LEFT JOIN clientes c ON c.id = p.cliente_id`;

export type Filtros = {
  estado?: string[] | undefined;
  estadoPago?: string[] | undefined;
  tipo?: string | undefined;
  clienteId?: number | undefined;
  desdeUtc?: string | undefined;
  hastaUtc?: string | undefined; // exclusivo
  q?: string | undefined;
  cursor?: number | undefined;
  limit: number;
};

export function listar(db: Db, f: Filtros): Promise<FilaTarjeta[]> {
  const w: SQL[] = [];
  if (f.estado) w.push(sql`p.estado IN (${lista(f.estado)})`);
  if (f.estadoPago) w.push(sql`p.estado_pago IN (${lista(f.estadoPago)})`);
  if (f.tipo) w.push(sql`p.tipo_entrega = ${f.tipo}`);
  if (f.clienteId) w.push(sql`p.cliente_id = ${f.clienteId}`);
  if (f.desdeUtc) w.push(sql`p.created_at >= ${f.desdeUtc}`);
  if (f.hastaUtc) w.push(sql`p.created_at < ${f.hastaUtc}`);
  if (f.cursor) w.push(sql`p.id < ${f.cursor}`);
  if (f.q) {
    const patron = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const numero = f.q.replace(/^#/, '');
    w.push(
      /^\d+$/.test(numero)
        ? sql`(p.id = ${Number(numero)} OR c.nombre LIKE ${patron} ESCAPE '\\')`
        : sql`c.nombre LIKE ${patron} ESCAPE '\\'`,
    );
  }
  const where = w.length ? sql`WHERE ${sql.join(w, sql` AND `)}` : sql``;
  return db.all<FilaTarjeta>(
    sql`SELECT ${COLUMNAS_TARJETA} ${where} ORDER BY p.id DESC LIMIT ${f.limit + 1}`,
  );
}

/** Todos los no finales + los finalizados/cancelados dentro de [inicioUtc, finUtc), sin mostrador. */
export function tablero(db: Db, inicioUtc: string, finUtc: string): Promise<FilaTarjeta[]> {
  return db.all<FilaTarjeta>(sql`SELECT ${COLUMNAS_TARJETA}
    WHERE p.tipo_entrega <> 'mostrador'
      AND (p.estado NOT IN (${lista(ESTADOS_FINALES)})
       OR (p.finalizado_at >= ${inicioUtc} AND p.finalizado_at < ${finUtc}))
    ORDER BY p.created_at, p.id`);
}

export const cabecera = (db: Db, id: number) =>
  db
    .select({
      id: pedidos.id,
      clienteId: pedidos.clienteId,
      clienteNombre: clientes.nombre,
      clienteTelefono: clientes.telefono,
      clienteDocumentoTipo: clientes.documentoTipo,
      clienteDocumento: clientes.documento,
      tipoEntrega: pedidos.tipoEntrega,
      direccionEntrega: pedidos.direccionEntrega,
      estado: pedidos.estado,
      estadoPago: pedidos.estadoPago,
      subtotal: pedidos.subtotal,
      descuento: pedidos.descuento,
      costoEnvio: pedidos.costoEnvio,
      total: pedidos.total,
      totalPagado: pedidos.totalPagado,
      fechaCompromiso: pedidos.fechaCompromiso,
      tokenSeguimiento: pedidos.tokenSeguimiento,
      notas: pedidos.notas,
      createdBy: pedidos.createdBy,
      createdAt: pedidos.createdAt,
      updatedAt: pedidos.updatedAt,
      finalizadoAt: pedidos.finalizadoAt,
    })
    .from(pedidos)
    .leftJoin(clientes, eq(clientes.id, pedidos.clienteId))
    .where(eq(pedidos.id, id))
    .limit(1);

export const items = (db: Db, pedidoId: number) =>
  db.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, pedidoId)).orderBy(pedidoItems.id);

export const lotesAsignados = (db: Db, pedidoId: number) =>
  db
    .select({
      pedidoItemId: pedidoItemLotes.pedidoItemId,
      loteId: pedidoItemLotes.loteId,
      codigoLote: lotes.codigoLote,
      fechaVencimiento: lotes.fechaVencimiento,
      cantidad: pedidoItemLotes.cantidad,
      costoUnitario: pedidoItemLotes.costoUnitario,
    })
    .from(pedidoItemLotes)
    .innerJoin(pedidoItems, eq(pedidoItems.id, pedidoItemLotes.pedidoItemId))
    .innerJoin(lotes, eq(lotes.id, pedidoItemLotes.loteId))
    .where(eq(pedidoItems.pedidoId, pedidoId))
    .orderBy(pedidoItemLotes.id);

export const eventos = (db: Db, pedidoId: number) =>
  db
    .select({
      id: pedidoEventos.id,
      estadoAnterior: pedidoEventos.estadoAnterior,
      estadoNuevo: pedidoEventos.estadoNuevo,
      nota: pedidoEventos.nota,
      usuarioId: pedidoEventos.usuarioId,
      usuarioNombre: usuarios.nombre,
      createdAt: pedidoEventos.createdAt,
    })
    .from(pedidoEventos)
    .innerJoin(usuarios, eq(usuarios.id, pedidoEventos.usuarioId))
    .where(eq(pedidoEventos.pedidoId, pedidoId))
    .orderBy(asc(pedidoEventos.id));

export const direccionDeCliente = (db: Db, clienteId: number, id: number) =>
  db
    .select()
    .from(clienteDirecciones)
    .where(
      and(
        eq(clienteDirecciones.id, id),
        eq(clienteDirecciones.clienteId, clienteId),
        eq(clienteDirecciones.activo, true),
      ),
    )
    .limit(1);

export type FilaStockItem = {
  productoId: number;
  nombre: string;
  unidad: string;
  solicitado: number;
  fisico: number;
  comprometido: number;
};

/**
 * Por producto del pedido: lo solicitado, el físico no vencido y lo comprometido por OTROS
 * pedidos (estados que comprometen stock). Una consulta.
 */
export function stockDelPedido(db: Db, pedidoId: number, hoy: string): Promise<FilaStockItem[]> {
  return db.all<FilaStockItem>(sql`
    SELECT pi.producto_id AS productoId, pi.nombre_producto AS nombre, pi.unidad,
      SUM(pi.cantidad) AS solicitado,
      COALESCE((SELECT SUM(l.cantidad_actual) FROM lotes l
        WHERE l.producto_id = pi.producto_id
          AND (l.fecha_vencimiento IS NULL OR l.fecha_vencimiento >= ${hoy})), 0) AS fisico,
      COALESCE((SELECT SUM(x.cantidad) FROM pedido_items x JOIN pedidos pe ON pe.id = x.pedido_id
        WHERE x.producto_id = pi.producto_id AND pe.id <> ${pedidoId}
          AND pe.estado IN (${lista(ESTADOS_COMPROMETEN_STOCK)})), 0) AS comprometido
    FROM pedido_items pi WHERE pi.pedido_id = ${pedidoId}
    GROUP BY pi.producto_id ORDER BY MIN(pi.id)`);
}

/** Lotes no vencidos con stock de los productos dados, en orden FEFO. */
export function lotesFEFO(db: Db, productoIds: number[], hoy: string) {
  return db
    .select({
      id: lotes.id,
      productoId: lotes.productoId,
      fechaVencimiento: lotes.fechaVencimiento,
      cantidadActual: lotes.cantidadActual,
      costoUnitario: lotes.costoUnitario,
    })
    .from(lotes)
    .where(
      and(
        sql`${lotes.productoId} IN (${sql.join(
          productoIds.map((i) => sql`${i}`),
          sql`, `,
        )})`,
        sql`${lotes.cantidadActual} > 0`,
        sql`(${lotes.fechaVencimiento} IS NULL OR ${lotes.fechaVencimiento} >= ${hoy})`,
      ),
    )
    .orderBy(sql`${lotes.fechaVencimiento} IS NULL`, asc(lotes.fechaVencimiento), asc(lotes.id));
}

// ---------- escrituras ----------

export function tokenSeguimiento(): string {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Las inserciones `...Si` son INSERT ... SELECT de una fila constante filtrada por `donde` (0 o 1 fila). */
const eventoSi = (
  db: Db,
  donde: SQL,
  e: {
    pedidoId: number | SQL;
    anterior: string | null;
    nuevo: string;
    nota: string | null;
    usuarioId: number;
  },
) =>
  db.insert(pedidoEventos).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        pedidoId: sql<number>`${e.pedidoId}`.as('pedido_id'),
        estadoAnterior: sql<string | null>`${e.anterior}`.as('estado_anterior'),
        estadoNuevo: sql<string>`${e.nuevo}`.as('estado_nuevo'),
        nota: sql<string | null>`${e.nota}`.as('nota'),
        usuarioId: sql<number>`${e.usuarioId}`.as('usuario_id'),
        createdAt: sql<string>`${ahora}`.as('created_at'),
      })
      .from(pedidos)
      .where(donde),
  );

const itemSi = (db: Db, donde: SQL, i: ItemCalculado, pedidoId: number | SQL) =>
  db.insert(pedidoItems).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        pedidoId: sql<number>`${pedidoId}`.as('pedido_id'),
        productoId: k(i.productoId, 'producto_id'),
        nombreProducto: k(i.nombreProducto, 'nombre_producto'),
        unidad: k(i.unidad, 'unidad'),
        cantidad: k(i.cantidad, 'cantidad'),
        precioUnitario: k(i.precioUnitario, 'precio_unitario'),
        descuento: k(i.descuento, 'descuento'),
        subtotal: k(i.subtotal, 'subtotal'),
      })
      .from(pedidos)
      .where(donde),
  );

const direccionSi = (db: Db, donde: SQL, clienteId: number, d: DireccionNueva) =>
  db.insert(clienteDirecciones).select(
    db
      .select({
        id: sql<number>`NULL`.as('id'),
        clienteId: k(clienteId, 'cliente_id'),
        direccion: k(d.direccion, 'direccion'),
        distrito: k(d.distrito, 'distrito'),
        referencia: sql<string | null>`NULL`.as('referencia'),
        principal:
          sql<number>`NOT EXISTS (SELECT 1 FROM cliente_direcciones WHERE cliente_id = ${clienteId} AND activo = 1 AND principal = 1)`.as(
            'principal',
          ),
        activo: sql<number>`1`.as('activo'),
        createdAt: sql<string>`${ahora}`.as('created_at'),
        updatedAt: sql<string>`${ahora}`.as('updated_at'),
      })
      .from(pedidos)
      .where(donde),
  );

/**
 * Crea pedido, items, evento inicial (y dirección guardada) en UN batch. Encadenado de ids como
 * en compras: el pedido se inserta primero; el resto filtra por `pedidos.id = MAX(id)`, que
 * dentro del batch es el pedido recién creado.
 */
export function crear(
  db: Db,
  c: Cabecera,
  token: string,
  usuarioId: number,
  lineas: ItemCalculado[],
  dirNueva?: DireccionNueva,
) {
  const ultimo = sql`${pedidos.id} = (SELECT MAX(id) FROM pedidos)`;
  const pedidoId = sql`(SELECT MAX(id) FROM pedidos)`;
  const [insertPedido, ...resto] = [
    db
      .insert(pedidos)
      .values({ ...c, estado: 'pendiente', tokenSeguimiento: token, createdBy: usuarioId })
      .returning({ id: pedidos.id }),
    ...lineas.map((i) => itemSi(db, ultimo, i, pedidoId)),
    eventoSi(db, ultimo, {
      pedidoId,
      anterior: null,
      nuevo: 'pendiente',
      nota: null,
      usuarioId,
    }),
    ...(dirNueva ? [direccionSi(db, ultimo, c.clienteId, dirNueva)] : []),
  ];
  return db.batch([insertPedido, ...resto] as [typeof insertPedido, ...typeof resto]);
}

/**
 * Edita un pedido `pendiente`. Compuerta: el UPDATE exige `estado = 'pendiente'` y fija un
 * `updated_at` propio; el resto (borrar e insertar items, evento) solo ocurre si esa edición
 * ocurrió, así una carrera deja 0 filas y el servicio responde 409. También exige que el
 * `total_pagado` siga siendo el leído (un pago concurrente invalida el cálculo de `estado_pago`).
 */
export function actualizar(
  db: Db,
  id: number,
  c: Cabecera,
  totalPagado: number,
  usuarioId: number,
  lineas: ItemCalculado[],
  dirNueva?: DireccionNueva,
) {
  const ts = marcaUnica();
  const hecha = sql`${pedidos.id} = ${id} AND ${pedidos.estado} = 'pendiente' AND ${pedidos.updatedAt} = ${ts}`;
  const [gate, ...resto] = [
    db
      .update(pedidos)
      .set({ ...c, estadoPago: estadoPago(c.total, totalPagado), updatedAt: ts })
      .where(
        and(
          eq(pedidos.id, id),
          eq(pedidos.estado, 'pendiente'),
          eq(pedidos.totalPagado, totalPagado),
        ),
      )
      .returning({ id: pedidos.id }),
    db
      .delete(pedidoItems)
      .where(
        and(
          eq(pedidoItems.pedidoId, id),
          sql`EXISTS (SELECT 1 FROM pedidos WHERE id = ${id} AND estado = 'pendiente' AND updated_at = ${ts})`,
        ),
      ),
    ...lineas.map((i) => itemSi(db, hecha, i, id)),
    eventoSi(db, hecha, {
      pedidoId: id,
      anterior: 'pendiente',
      nuevo: 'pendiente',
      nota: 'Pedido editado',
      usuarioId,
    }),
    ...(dirNueva ? [direccionSi(db, hecha, c.clienteId, dirNueva)] : []),
  ];
  return db.batch([gate, ...resto] as [typeof gate, ...typeof resto]);
}

export type CambioEstado = {
  id: number;
  desde: string;
  hacia: string;
  nota: string | null;
  usuarioId: number;
  finaliza: boolean;
  /** Solo en entrega/retiro: asignaciones por item (FEFO ya calculado). */
  salidas: { itemId: number; productoId: number; asignaciones: Asignacion[] }[];
};

/**
 * Cambia el estado en UN batch. La primera sentencia es la compuerta (`estado = :desde`) con
 * un `updated_at` propio; todo lo demás (evento, descuentos de lote, movimientos y
 * `pedido_item_lotes`) se condiciona a `EXISTS (pedido en :hacia con ese updated_at)`.
 * Una carrera produce 0 filas en la compuerta y ningún dato parcial.
 */
export function cambiarEstado(db: Db, x: CambioEstado) {
  const ts = marcaUnica();
  const hecho = sql`${pedidos.id} = ${x.id} AND ${pedidos.estado} = ${x.hacia} AND ${pedidos.updatedAt} = ${ts}`;
  const hechoRaw = sql`EXISTS (SELECT 1 FROM pedidos WHERE id = ${x.id} AND estado = ${x.hacia} AND updated_at = ${ts})`;
  const sentencias = x.salidas.flatMap((s) =>
    s.asignaciones.flatMap((a) => [
      db
        .update(lotes)
        .set({ cantidadActual: sql`${lotes.cantidadActual} - ${a.cantidad}`, updatedAt: ts })
        .where(and(eq(lotes.id, a.loteId), hechoRaw)),
      db.insert(movimientosInventario).select(
        db
          .select({
            id: sql<number>`NULL`.as('id'),
            productoId: k(s.productoId, 'producto_id'),
            loteId: k(a.loteId, 'lote_id'),
            tipo: sql<string>`'salida_venta'`.as('tipo'),
            cantidad: k(-a.cantidad, 'cantidad'),
            costoUnitario: k(a.costoUnitario, 'costo_unitario'),
            referenciaTipo: sql<string>`'pedido'`.as('referencia_tipo'),
            referenciaId: k(x.id, 'referencia_id'),
            motivo: sql<string | null>`NULL`.as('motivo'),
            usuarioId: k(x.usuarioId, 'usuario_id'),
            createdAt: sql<string>`${ahora}`.as('created_at'),
          })
          .from(pedidos)
          .where(hecho),
      ),
      db.insert(pedidoItemLotes).select(
        db
          .select({
            id: sql<number>`NULL`.as('id'),
            pedidoItemId: k(s.itemId, 'pedido_item_id'),
            loteId: k(a.loteId, 'lote_id'),
            cantidad: k(a.cantidad, 'cantidad'),
            costoUnitario: k(a.costoUnitario, 'costo_unitario'),
          })
          .from(pedidos)
          .where(hecho),
      ),
    ]),
  );
  const [gate, ...resto] = [
    db
      .update(pedidos)
      .set({
        estado: x.hacia as never,
        updatedAt: ts,
        ...(x.finaliza ? { finalizadoAt: ts } : {}),
      })
      .where(
        and(
          eq(pedidos.id, x.id),
          eq(pedidos.estado, x.desde as never),
          // No se cancela con pagos registrados (un pago concurrente deja 0 filas → 409).
          x.hacia === 'cancelado' ? eq(pedidos.totalPagado, 0) : undefined,
        ),
      )
      .returning({ id: pedidos.id }),
    eventoSi(db, hecho, {
      pedidoId: x.id,
      anterior: x.desde,
      nuevo: x.hacia,
      nota: x.nota,
      usuarioId: x.usuarioId,
    }),
    ...sentencias,
  ];
  return db.batch([gate, ...resto] as [typeof gate, ...typeof resto]);
}

/** Por producto: físico no vencido y comprometido por pedidos que comprometen stock. */
export function stockDisponible(
  db: Db,
  productoIds: number[],
  hoy: string,
): Promise<{ productoId: number; fisico: number; comprometido: number }[]> {
  return db.all(sql`
    SELECT p.id AS productoId,
      COALESCE((SELECT SUM(l.cantidad_actual) FROM lotes l
        WHERE l.producto_id = p.id
          AND (l.fecha_vencimiento IS NULL OR l.fecha_vencimiento >= ${hoy})), 0) AS fisico,
      COALESCE((SELECT SUM(x.cantidad) FROM pedido_items x JOIN pedidos pe ON pe.id = x.pedido_id
        WHERE x.producto_id = p.id
          AND pe.estado IN (${lista(ESTADOS_COMPROMETEN_STOCK)})), 0) AS comprometido
    FROM productos p WHERE p.id IN (${sql.join(
      productoIds.map((i) => sql`${i}`),
      sql`, `,
    )})`);
}

export type VentaMostrador = {
  clienteId: number | null;
  subtotal: number;
  descuento: number;
  total: number;
  notas: string | null;
  token: string;
  usuarioId: number;
  items: ItemCalculado[];
  /** `itemIndex`: posición del item en `items` (el id real aún no existe). */
  salidas: { itemIndex: number; productoId: number; asignaciones: Asignacion[] }[];
  pagos: Omit<PagoNuevo, 'tipo'>[];
};

/**
 * Venta de mostrador en UN batch: pedido directamente `entregado`, items, evento
 * `NULL → entregado`, descuento FEFO de lotes (con movimientos `salida_venta` y
 * `pedido_item_lotes`) y pagos. Si algo falla (p. ej. el CHECK de stock del lote), el batch
 * entero se revierte. Los ids se encadenan por `MAX(id)` como en `crear`; los items por su
 * posición dentro del pedido recién creado.
 */
export function crearMostrador(db: Db, v: VentaMostrador) {
  const ts = marcaUnica();
  const pagado = v.pagos.reduce((t, p) => t + p.monto, 0);
  const ultimo = sql`${pedidos.id} = (SELECT MAX(id) FROM pedidos)`;
  const pedidoId = sql`(SELECT MAX(id) FROM pedidos)`;
  const itemId = (index: number) =>
    sql<number>`(SELECT id FROM pedido_items WHERE pedido_id = (SELECT MAX(id) FROM pedidos) ORDER BY id LIMIT 1 OFFSET ${index})`;
  const salidas = v.salidas.flatMap((s) =>
    s.asignaciones.flatMap((a) => [
      db
        .update(lotes)
        .set({ cantidadActual: sql`${lotes.cantidadActual} - ${a.cantidad}`, updatedAt: ts })
        .where(eq(lotes.id, a.loteId)),
      db.insert(movimientosInventario).select(
        db
          .select({
            id: sql<number>`NULL`.as('id'),
            productoId: k(s.productoId, 'producto_id'),
            loteId: k(a.loteId, 'lote_id'),
            tipo: sql<string>`'salida_venta'`.as('tipo'),
            cantidad: k(-a.cantidad, 'cantidad'),
            costoUnitario: k(a.costoUnitario, 'costo_unitario'),
            referenciaTipo: sql<string>`'pedido'`.as('referencia_tipo'),
            referenciaId: sql<number>`${pedidoId}`.as('referencia_id'),
            motivo: sql<string | null>`NULL`.as('motivo'),
            usuarioId: k(v.usuarioId, 'usuario_id'),
            createdAt: sql<string>`${ahora}`.as('created_at'),
          })
          .from(pedidos)
          .where(ultimo),
      ),
      db.insert(pedidoItemLotes).select(
        db
          .select({
            id: sql<number>`NULL`.as('id'),
            pedidoItemId: sql<number>`${itemId(s.itemIndex)}`.as('pedido_item_id'),
            loteId: k(a.loteId, 'lote_id'),
            cantidad: k(a.cantidad, 'cantidad'),
            costoUnitario: k(a.costoUnitario, 'costo_unitario'),
          })
          .from(pedidos)
          .where(ultimo),
      ),
    ]),
  );
  const [insertPedido, ...resto] = [
    db
      .insert(pedidos)
      .values({
        clienteId: v.clienteId,
        tipoEntrega: 'mostrador',
        estado: 'entregado',
        estadoPago: estadoPago(v.total, pagado),
        subtotal: v.subtotal,
        descuento: v.descuento,
        costoEnvio: 0,
        total: v.total,
        totalPagado: pagado,
        notas: v.notas,
        tokenSeguimiento: v.token,
        createdBy: v.usuarioId,
        updatedAt: ts,
        finalizadoAt: ts,
      })
      .returning({ id: pedidos.id }),
    ...v.items.map((i) => itemSi(db, ultimo, i, pedidoId)),
    eventoSi(db, ultimo, {
      pedidoId,
      anterior: null,
      nuevo: 'entregado',
      nota: null,
      usuarioId: v.usuarioId,
    }),
    ...salidas,
    ...v.pagos.map((p) => pagoSi(db, ultimo, pedidoId, { ...p, tipo: 'pago' }, v.usuarioId)),
  ];
  return db.batch([insertPedido, ...resto] as [typeof insertPedido, ...typeof resto]);
}
