import { clientes, productos } from '@leche/db';
import { eq, inArray } from 'drizzle-orm';
import {
  type CambioEstadoInput,
  esCantidadValida,
  formatCantidad,
  hoyLima,
  importe,
  type PedidoCreate,
  type PedidosQuery,
  puedeCambiarEstado,
  puedeTransicionar,
  type Rol,
  requiereNota,
  saldo,
  siguientesEstadosPara,
  sumarDias,
  UNIDAD_INFO,
  type Unidad,
  type VentaMostradorCreate,
} from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import * as pagosRepo from '../pagos/repo.ts';
import { asignarFEFO } from './fefo.ts';
import * as repo from './repo.ts';

const invalido = (message: string, details?: unknown) =>
  new AppError('VALIDATION_ERROR', message, 400, details);

// Medianoche de Lima (UTC-5) expresada en UTC.
const inicioDiaUtc = (fecha: string) => `${fecha}T05:00:00.000Z`;

type FilaTarjeta = Awaited<ReturnType<typeof repo.listar>>[number];

function tarjeta(f: FilaTarjeta, rol: Rol) {
  const lineas = JSON.parse(f.items) as { n: string; u: Unidad; c: number }[];
  const { items: _items, ...resto } = f;
  return {
    ...resto,
    itemsCount: lineas.length,
    resumen: lineas.map((l) => `${formatCantidad(l.c, l.u)} ${l.n}`).join(' · '),
    saldo: saldo(f.total, f.totalPagado),
    siguientes: siguientesEstadosPara(rol, f.tipo, f.estado as never),
  };
}

export async function listar(db: Db, q: PedidosQuery, user: AuthUser) {
  const filas = await repo.listar(db, {
    estado: q.estado,
    estadoPago: q.estadoPago,
    tipo: q.tipo,
    clienteId: q.clienteId,
    desdeUtc: q.desde ? inicioDiaUtc(q.desde) : undefined,
    hastaUtc: q.hasta ? inicioDiaUtc(sumarDias(q.hasta, 1)) : undefined,
    q: q.q,
    cursor: q.cursor,
    limit: q.limit,
  });
  const items = filas.slice(0, q.limit).map((f) => tarjeta(f, user.rol));
  const ultimo = items[items.length - 1];
  return { items, nextCursor: filas.length > q.limit && ultimo ? ultimo.id : null };
}

export async function tablero(db: Db, user: AuthUser) {
  const hoy = hoyLima();
  const filas = await repo.tablero(db, inicioDiaUtc(hoy), inicioDiaUtc(sumarDias(hoy, 1)));
  return filas.map((f) => tarjeta(f, user.rol));
}

export async function obtener(db: Db, id: number, user: AuthUser) {
  const [p] = await repo.cabecera(db, id);
  if (!p) throw notFound('Pedido');
  const [items, asignados, eventos, pagos] = await Promise.all([
    repo.items(db, id),
    repo.lotesAsignados(db, id),
    repo.eventos(db, id),
    pagosRepo.delPedido(db, id),
  ]);
  // Margen solo para admin y con lotes asignados (costo real FEFO); el envío no cuenta.
  const margen =
    user.rol === 'admin' && asignados.length > 0
      ? (() => {
          const costo = asignados.reduce(
            (t, l) => t + Math.round((l.cantidad * l.costoUnitario) / 1000),
            0,
          );
          return { costo, margen: p.subtotal - p.descuento - costo };
        })()
      : {};
  return {
    ...p,
    ...margen,
    saldo: saldo(p.total, p.totalPagado),
    pagos,
    items: items.map((i) => ({
      ...i,
      lotes: asignados.filter((l) => l.pedidoItemId === i.id),
    })),
    eventos,
    siguientes: siguientesEstadosPara(user.rol, p.tipoEntrega, p.estado),
  };
}

/** Valida los items contra el catálogo y calcula importes con los precios vigentes. */
async function calcularItems(db: Db, entrada: PedidoCreate['items']) {
  const ids = [...new Set(entrada.map((i) => i.productoId))];
  const filas = await db.select().from(productos).where(inArray(productos.id, ids));
  const porId = new Map(filas.map((p) => [p.id, p]));

  const items: repo.ItemCalculado[] = entrada.map((i, index) => {
    const p = porId.get(i.productoId);
    if (!p) throw notFound(`Producto ${i.productoId}`);
    if (!p.activo) {
      throw new AppError('PRODUCTO_INACTIVO', `El producto ${p.sku} está inactivo`, 422, {
        productoId: p.id,
      });
    }
    if (!esCantidadValida(i.cantidad, p.unidad)) {
      const msg = UNIDAD_INFO[p.unidad].permiteFraccion
        ? 'La cantidad debe ser mayor a 0'
        : `El producto ${p.sku} solo admite cantidades enteras`;
      throw invalido(msg, { index, campo: 'cantidad' });
    }
    const bruto = importe(p.precioVenta, i.cantidad);
    const descuento = i.descuento ?? 0;
    if (descuento > bruto) {
      throw invalido('El descuento del item supera su importe', { index, campo: 'descuento' });
    }
    return {
      productoId: p.id,
      nombreProducto: p.nombre,
      unidad: p.unidad,
      cantidad: i.cantidad,
      precioUnitario: p.precioVenta,
      descuento,
      subtotal: bruto - descuento,
    };
  });
  return items;
}

/** Valida y calcula cabecera e items con los precios vigentes del servidor. */
async function preparar(db: Db, input: PedidoCreate) {
  const [cliente] = await db
    .select({ id: clientes.id, activo: clientes.activo })
    .from(clientes)
    .where(eq(clientes.id, input.clienteId));
  if (!cliente) throw notFound('Cliente');
  if (!cliente.activo) throw new AppError('CLIENTE_INACTIVO', 'El cliente está inactivo', 422);

  const items = await calcularItems(db, input.items);

  const subtotal = items.reduce((t, i) => t + i.subtotal, 0);
  const descuento = input.descuento ?? 0;
  if (descuento > subtotal)
    throw invalido('El descuento supera el subtotal', { campo: 'descuento' });
  const costoEnvio = input.tipoEntrega === 'despacho' ? (input.costoEnvio ?? 0) : 0;

  let direccionEntrega: string | null = null;
  let dirNueva: repo.DireccionNueva | undefined;
  if (input.tipoEntrega === 'despacho') {
    if (input.direccionId !== undefined) {
      const [d] = await repo.direccionDeCliente(db, input.clienteId, input.direccionId);
      if (!d) throw notFound('Dirección');
      direccionEntrega = d.distrito ? `${d.direccion}, ${d.distrito}` : d.direccion;
    } else if (input.direccionTexto) {
      direccionEntrega = input.direccionTexto;
      if (input.guardarDireccion) dirNueva = { direccion: input.direccionTexto, distrito: null };
    }
  }

  return {
    cabecera: {
      clienteId: input.clienteId,
      tipoEntrega: input.tipoEntrega,
      direccionEntrega,
      subtotal,
      descuento,
      costoEnvio,
      total: subtotal - descuento + costoEnvio,
      fechaCompromiso: input.fechaCompromiso ?? null,
      notas: input.notas ?? null,
    } satisfies repo.Cabecera,
    items,
    dirNueva,
  };
}

export async function crear(db: Db, input: PedidoCreate, user: AuthUser) {
  const p = await preparar(db, input);
  const [creado] = await repo.crear(
    db,
    p.cabecera,
    repo.tokenSeguimiento(),
    user.id,
    p.items,
    p.dirNueva,
  );
  const id = creado[0]?.id;
  if (id === undefined) throw new AppError('INTERNAL_ERROR', 'No se pudo crear el pedido', 500);
  return obtener(db, id, user);
}

export async function actualizar(db: Db, id: number, input: PedidoCreate, user: AuthUser) {
  const [actual] = await repo.cabecera(db, id);
  if (!actual) throw notFound('Pedido');
  if (actual.estado !== 'pendiente') {
    throw new AppError('CONFLICT', 'Solo se puede editar un pedido pendiente', 409);
  }
  const p = await preparar(db, input);
  if (p.cabecera.total < actual.totalPagado) {
    throw new AppError(
      'TOTAL_MENOR_QUE_PAGADO',
      'El nuevo total es menor a lo ya pagado; devuelve el excedente antes de editar',
      409,
      { total: p.cabecera.total, totalPagado: actual.totalPagado },
    );
  }
  const [gate] = await repo.actualizar(
    db,
    id,
    p.cabecera,
    actual.totalPagado,
    user.id,
    p.items,
    p.dirNueva,
  );
  if (gate.length === 0) {
    throw new AppError('CONFLICT', 'El pedido cambió mientras se editaba; reintenta', 409);
  }
  return obtener(db, id, user);
}

type FaltaStock = {
  productoId: number;
  nombre: string;
  unidad: string;
  solicitado: number;
  disponible: number;
};

const stockInsuficiente = (details: FaltaStock[]) =>
  new AppError('STOCK_INSUFICIENTE', 'Stock insuficiente para el pedido', 409, details);

export async function cambiarEstado(db: Db, id: number, input: CambioEstadoInput, user: AuthUser) {
  const [p] = await repo.cabecera(db, id);
  if (!p) throw notFound('Pedido');
  const { estado: hacia } = input;
  const nota = input.nota?.trim() || null;

  if (!puedeTransicionar(p.tipoEntrega, p.estado, hacia)) {
    throw new AppError('TRANSICION_INVALIDA', `No se puede pasar de ${p.estado} a ${hacia}`, 422, {
      desde: p.estado,
      hacia,
    });
  }
  if (!puedeCambiarEstado(user.rol, p.tipoEntrega, p.estado, hacia)) {
    throw new AppError('FORBIDDEN', 'No tienes permiso para este cambio de estado', 403);
  }
  if (requiereNota(p.estado, hacia) && !nota) {
    throw invalido('Esta transición requiere una nota', { campo: 'nota' });
  }
  if (hacia === 'cancelado' && p.totalPagado > 0) {
    throw new AppError('PEDIDO_CON_PAGOS', 'Registra la devolución antes de cancelar', 409, {
      totalPagado: p.totalPagado,
    });
  }

  const hoy = hoyLima();
  let salidas: repo.CambioEstado['salidas'] = [];
  if (hacia === 'confirmado') {
    const falta: FaltaStock[] = (await repo.stockDelPedido(db, id, hoy))
      .map((s) => ({ ...s, disponible: s.fisico - s.comprometido }))
      .filter((s) => s.solicitado > s.disponible)
      .map((s) => ({
        productoId: s.productoId,
        nombre: s.nombre,
        unidad: s.unidad,
        solicitado: s.solicitado,
        disponible: Math.max(s.disponible, 0),
      }));
    if (falta.length > 0) throw stockInsuficiente(falta);
  } else if (hacia === 'entregado' || hacia === 'retirado') {
    salidas = await planificarSalidas(db, id, hoy);
  }

  const [gate] = await repo.cambiarEstado(db, {
    id,
    desde: p.estado,
    hacia,
    nota,
    usuarioId: user.id,
    finaliza: hacia === 'entregado' || hacia === 'retirado' || hacia === 'cancelado',
    salidas,
  });
  if (gate.length === 0) {
    throw new AppError('CONFLICT', 'El pedido cambió mientras se actualizaba; reintenta', 409);
  }
  return obtener(db, id, user);
}

/** FEFO por item, descontando de una copia en memoria lo ya asignado a items previos. */
async function planificarSalidas(db: Db, id: number, hoy: string) {
  const items = await repo.items(db, id);
  const productoIds = [...new Set(items.map((i) => i.productoId))];
  const todos = await repo.lotesFEFO(db, productoIds, hoy);
  const restante = new Map(todos.map((l) => [l.id, l.cantidadActual]));
  const faltas: FaltaStock[] = [];
  const salidas: repo.CambioEstado['salidas'] = [];
  for (const item of items) {
    const delProducto = todos
      .filter((l) => l.productoId === item.productoId)
      .map((l) => ({ ...l, cantidadActual: restante.get(l.id) ?? 0 }));
    const { asignaciones, faltante } = asignarFEFO(delProducto, item.cantidad);
    if (faltante > 0) {
      faltas.push({
        productoId: item.productoId,
        nombre: item.nombreProducto,
        unidad: item.unidad,
        solicitado: item.cantidad,
        disponible: item.cantidad - faltante,
      });
      continue;
    }
    for (const a of asignaciones) {
      restante.set(a.loteId, (restante.get(a.loteId) ?? 0) - a.cantidad);
    }
    salidas.push({ itemId: item.id, productoId: item.productoId, asignaciones });
  }
  if (faltas.length > 0) throw stockInsuficiente(faltas);
  return salidas;
}

/**
 * Venta de mostrador: pedido `entregado` desde el inicio, FEFO y pagos en un único batch.
 * Se valida contra el disponible (físico no vencido − comprometido por pedidos confirmados).
 */
export async function crearMostrador(db: Db, input: VentaMostradorCreate, user: AuthUser) {
  if (input.clienteId !== undefined) {
    const [cliente] = await db
      .select({ activo: clientes.activo })
      .from(clientes)
      .where(eq(clientes.id, input.clienteId));
    if (!cliente) throw notFound('Cliente');
    if (!cliente.activo) throw new AppError('CLIENTE_INACTIVO', 'El cliente está inactivo', 422);
  }
  const items = await calcularItems(db, input.items);
  const subtotal = items.reduce((t, i) => t + i.subtotal, 0);
  const descuento = input.descuento ?? 0;
  if (descuento > subtotal)
    throw invalido('El descuento supera el subtotal', { campo: 'descuento' });
  const total = subtotal - descuento;

  const pagos = (input.pagos ?? []).map((p) => ({
    metodo: p.metodo,
    monto: p.monto,
    referencia: p.referencia ?? null,
  }));
  const pagado = pagos.reduce((t, p) => t + p.monto, 0);
  if (input.clienteId === undefined && pagado !== total) {
    throw new AppError('PAGO_INCOMPLETO', 'Sin cliente, el pago debe cubrir el total', 422, {
      total,
      pagado,
    });
  }
  if (pagado > total) {
    throw new AppError('PAGO_EXCEDE_SALDO', 'Los pagos superan el total de la venta', 422, {
      saldo: total,
      monto: pagado,
    });
  }

  const hoy = hoyLima();
  const productoIds = [...new Set(items.map((i) => i.productoId))];
  const [stock, todos] = await Promise.all([
    repo.stockDisponible(db, productoIds, hoy),
    repo.lotesFEFO(db, productoIds, hoy),
  ]);
  const disponible = new Map(stock.map((s) => [s.productoId, s.fisico - s.comprometido]));
  const faltas: FaltaStock[] = [];
  for (const id of productoIds) {
    const delProducto = items.filter((i) => i.productoId === id);
    const solicitado = delProducto.reduce((t, i) => t + i.cantidad, 0);
    const libre = Math.max(disponible.get(id) ?? 0, 0);
    if (solicitado > libre) {
      faltas.push({
        productoId: id,
        nombre: delProducto[0]?.nombreProducto ?? '',
        unidad: delProducto[0]?.unidad ?? 'unidad',
        solicitado,
        disponible: libre,
      });
    }
  }
  if (faltas.length > 0) throw stockInsuficiente(faltas);

  const restante = new Map(todos.map((l) => [l.id, l.cantidadActual]));
  const salidas: repo.VentaMostrador['salidas'] = [];
  for (const [itemIndex, item] of items.entries()) {
    const delProducto = todos
      .filter((l) => l.productoId === item.productoId)
      .map((l) => ({ ...l, cantidadActual: restante.get(l.id) ?? 0 }));
    const { asignaciones, faltante } = asignarFEFO(delProducto, item.cantidad);
    if (faltante > 0) {
      throw stockInsuficiente([
        {
          productoId: item.productoId,
          nombre: item.nombreProducto,
          unidad: item.unidad,
          solicitado: item.cantidad,
          disponible: item.cantidad - faltante,
        },
      ]);
    }
    for (const a of asignaciones) {
      restante.set(a.loteId, (restante.get(a.loteId) ?? 0) - a.cantidad);
    }
    salidas.push({ itemIndex, productoId: item.productoId, asignaciones });
  }

  const [creado] = await repo.crearMostrador(db, {
    clienteId: input.clienteId ?? null,
    subtotal,
    descuento,
    total,
    notas: input.notas ?? null,
    token: repo.tokenSeguimiento(),
    usuarioId: user.id,
    items,
    salidas,
    pagos,
  });
  const id = creado[0]?.id;
  if (id === undefined) throw new AppError('INTERNAL_ERROR', 'No se pudo crear la venta', 500);
  return obtener(db, id, user);
}
