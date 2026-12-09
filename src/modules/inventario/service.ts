import { productos } from '@leche/db';
import { eq } from 'drizzle-orm';
import {
  type AjusteCreate,
  diasEntre,
  type EstadoLote,
  esCantidadValida,
  hoyLima,
  type KardexQuery,
  type LoteListQuery,
  type MermaCreate,
  type PorPedirFila,
  type PorPedirQuery,
  type StockQuery,
  sumarDias,
  UNIDAD_INFO,
} from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError, conflictFromDb, notFound } from '../../lib/errors.ts';
import { paginar } from '../../lib/page.ts';
import * as configuracion from '../configuracion/service.ts';
import * as repo from './repo.ts';

export async function stock(db: Db, q: StockQuery) {
  const filas = await repo.stock(db, hoyLima(), q.incluirInactivos);
  return filas.map((f) => {
    const { comprometido, porRegularizar } = f;
    // Lo vendido sin lote ya salió: se resta del físico y el disponible puede ser negativo.
    const disponible = f.fisico - comprometido - porRegularizar;
    return {
      productoId: f.id,
      sku: f.sku,
      nombre: f.nombre,
      unidad: f.unidad,
      activo: f.activo === 1,
      fisico: f.fisico,
      vencido: f.vencido,
      comprometido,
      porRegularizar,
      disponible,
      stockMinimo: f.stockMinimo,
      bajoMinimo: f.stockMinimo > 0 && disponible < f.stockMinimo,
      valorizado: f.valorizado,
      proximoVencimiento: f.proximoVencimiento,
    };
  });
}

/** Lo que falta comprar: encargado en pedidos abiertos + por regularizar − físico no vencido. */
export async function porPedir(db: Db, q: PorPedirQuery): Promise<PorPedirFila[]> {
  const filas = await repo.porPedir(db, hoyLima(), q.hasta);
  return filas
    .map((f) => ({
      productoId: f.productoId,
      sku: f.sku,
      nombre: f.nombre,
      unidad: f.unidad,
      encargado: f.encargado,
      porRegularizar: f.porRegularizar,
      disponible: f.fisico,
      faltante: Math.max(0, f.encargado + f.porRegularizar - f.fisico),
      pedidos: f.pedidos,
    }))
    .sort((a, b) => b.faltante - a.faltante || a.nombre.localeCompare(b.nombre));
}

type FilaLote = Awaited<ReturnType<typeof repo.obtenerLote>>[number];

function conEstado(l: FilaLote, hoy: string, limite: string) {
  const venc = l.fechaVencimiento;
  const estado: EstadoLote =
    !venc || venc > limite ? 'vigente' : venc < hoy ? 'vencido' : 'por_vencer';
  return { ...l, diasParaVencer: venc ? diasEntre(hoy, venc) : null, estado };
}

export async function listarLotes(db: Db, q: LoteListQuery) {
  const hoy = hoyLima();
  const limite = sumarDias(hoy, q.dias ?? (await configuracion.diasPorVencer(db)));
  const filas = await repo.listarLotes(db, q, hoy, limite);
  return filas.map((l) => conEstado(l, hoy, limite));
}

async function obtenerLote(db: Db, id: number) {
  const [l] = await repo.obtenerLote(db, id);
  if (!l) throw notFound('Lote');
  return l;
}

const invalido = (message: string, details?: unknown) =>
  new AppError('VALIDATION_ERROR', message, 400, details);

function validarCantidad(cantidad: number, unidad: keyof typeof UNIDAD_INFO) {
  if (!esCantidadValida(cantidad, unidad)) {
    throw invalido(
      UNIDAD_INFO[unidad].permiteFraccion
        ? 'La cantidad debe ser mayor a 0'
        : 'Este producto solo admite cantidades enteras',
      { campo: 'cantidad' },
    );
  }
}

/** Descuenta del lote; si no alcanza responde 409 STOCK_INSUFICIENTE con lo disponible. */
async function descontar(
  db: Db,
  loteId: number,
  cantidad: number,
  tipo: 'merma' | 'ajuste',
  motivo: string,
  user: AuthUser,
) {
  const lote = await obtenerLote(db, loteId);
  validarCantidad(cantidad, lote.unidad);
  try {
    await repo.moverLote(db, lote, -cantidad, { tipo, motivo, usuarioId: user.id });
  } catch (e) {
    if (conflictFromDb(e)?.code === 'STOCK_INSUFICIENTE') {
      const actual = await obtenerLote(db, loteId);
      throw new AppError('STOCK_INSUFICIENTE', 'La cantidad supera lo disponible en el lote', 409, {
        disponible: actual.cantidadActual,
        solicitado: cantidad,
        unidad: lote.unidad,
      });
    }
    throw e;
  }
  return obtenerLote(db, loteId);
}

export const registrarMerma = (db: Db, i: MermaCreate, user: AuthUser) =>
  descontar(db, i.loteId, i.cantidad, 'merma', i.motivo, user);

export async function registrarAjuste(db: Db, i: AjusteCreate, user: AuthUser) {
  if (i.cantidad < 0) {
    // El esquema garantiza loteId en ajustes negativos.
    const lote = await obtenerLote(db, i.loteId ?? 0);
    if (lote.productoId !== i.productoId) throw invalido('El lote no pertenece al producto');
    return descontar(db, lote.id, -i.cantidad, 'ajuste', i.motivo, user);
  }

  const [producto] = await db.select().from(productos).where(eq(productos.id, i.productoId));
  if (!producto) throw notFound('Producto');
  if (!producto.activo) {
    throw new AppError('PRODUCTO_INACTIVO', 'El producto está inactivo', 422, {
      productoId: producto.id,
    });
  }
  validarCantidad(i.cantidad, producto.unidad);

  if (i.loteId !== undefined) {
    const lote = await obtenerLote(db, i.loteId);
    if (lote.productoId !== producto.id) throw invalido('El lote no pertenece al producto');
    const excede = () =>
      new AppError(
        'AJUSTE_EXCEDE_LOTE',
        'El ajuste supera la cantidad inicial del lote; crea un ajuste sin lote',
        409,
        { cantidadInicial: lote.cantidadInicial, cantidadActual: lote.cantidadActual },
      );
    if (lote.cantidadActual + i.cantidad > lote.cantidadInicial) throw excede();
    try {
      await repo.moverLote(db, lote, i.cantidad, {
        tipo: 'ajuste',
        motivo: i.motivo,
        usuarioId: user.id,
      });
    } catch (e) {
      if (conflictFromDb(e)?.code === 'STOCK_INSUFICIENTE') throw excede();
      throw e;
    }
    return obtenerLote(db, lote.id);
  }

  // Positivo sin lote: nace un lote nuevo.
  if (producto.perecible && !i.fechaVencimiento) {
    throw invalido(`El producto ${producto.sku} es perecible: indica la fecha de vencimiento`, {
      campo: 'fechaVencimiento',
    });
  }
  const [, mov] = await repo.crearLoteAjuste(db, {
    productoId: producto.id,
    codigoLote: `AJ${hoyLima().replaceAll('-', '')}-${producto.sku}`,
    fechaVencimiento: i.fechaVencimiento ?? null,
    cantidad: i.cantidad,
    costoUnitario: i.costoUnitario ?? 0,
    motivo: i.motivo,
    usuarioId: user.id,
  });
  const loteId = mov[0]?.loteId;
  if (loteId === undefined) throw new AppError('INTERNAL_ERROR', 'No se pudo crear el ajuste', 500);
  return obtenerLote(db, loteId);
}

export async function kardex(db: Db, productoId: number, q: KardexQuery) {
  const [p] = await db
    .select({ id: productos.id, unidad: productos.unidad })
    .from(productos)
    .where(eq(productos.id, productoId));
  if (!p) throw notFound('Producto');
  const filas = await repo.kardex(db, productoId, q.cursor, q.limit);
  return { unidad: p.unidad, ...paginar(filas, q.limit) };
}
