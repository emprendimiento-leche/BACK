import { productos, proveedores } from '@leche/db';
import { eq, inArray } from 'drizzle-orm';
import {
  type CompraCreate,
  esCantidadValida,
  hoyLima,
  importe,
  UNIDAD_INFO,
} from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { paginar } from '../../lib/page.ts';
import { planificarRegularizacion } from './regularizar.ts';
import * as repo from './repo.ts';

export async function listar(db: Db, f: Parameters<typeof repo.listar>[1]) {
  return paginar(await repo.listar(db, f), f.limit);
}

export async function obtener(db: Db, id: number) {
  const [compra] = await repo.obtener(db, id);
  if (!compra) throw notFound('Compra');
  return { ...compra, items: await repo.items(db, id) };
}

const invalido = (message: string, details?: unknown) =>
  new AppError('VALIDATION_ERROR', message, 400, details);

export async function crear(db: Db, input: CompraCreate, user: AuthUser) {
  if (input.fecha > hoyLima()) throw invalido('La fecha de la compra no puede ser futura');

  const [proveedor] = await db
    .select({ id: proveedores.id, activo: proveedores.activo })
    .from(proveedores)
    .where(eq(proveedores.id, input.proveedorId));
  if (!proveedor) throw notFound('Proveedor');
  if (!proveedor.activo) {
    throw new AppError('PROVEEDOR_INACTIVO', 'El proveedor está inactivo', 422);
  }

  const ids = [...new Set(input.items.map((i) => i.productoId))];
  const filas = await db.select().from(productos).where(inArray(productos.id, ids));
  const porId = new Map(filas.map((p) => [p.id, p]));

  const fechaCodigo = input.fecha.replaceAll('-', '');
  const items: repo.ItemCalculado[] = input.items.map((i, index) => {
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
    if (p.perecible && !i.fechaVencimiento) {
      throw invalido(`El producto ${p.sku} es perecible: indica la fecha de vencimiento`, {
        index,
        campo: 'fechaVencimiento',
      });
    }
    if (i.fechaVencimiento && i.fechaVencimiento < input.fecha) {
      throw invalido('El vencimiento no puede ser anterior a la fecha de la compra', {
        index,
        campo: 'fechaVencimiento',
      });
    }
    return {
      productoId: p.id,
      cantidad: i.cantidad,
      costoUnitario: i.costoUnitario,
      subtotal: importe(i.costoUnitario, i.cantidad),
      codigoLote: i.codigoLote ?? `L${fechaCodigo}-${p.sku}`,
      fechaVencimiento: i.fechaVencimiento ?? null,
    };
  });

  // Los lotes nuevos (no vencidos) cubren primero lo vendido sin stock, lo más antiguo primero.
  const hoy = hoyLima();
  const pendientes = await repo.pendientesDeRegularizar(db, ids);
  const cobertura = planificarRegularizacion(
    pendientes,
    items.flatMap((i, ref) =>
      i.fechaVencimiento !== null && i.fechaVencimiento < hoy
        ? []
        : [
            {
              ref,
              productoId: i.productoId,
              fechaVencimiento: i.fechaVencimiento,
              cantidad: i.cantidad,
              costoUnitario: i.costoUnitario,
            },
          ],
    ),
  );

  const [creada] = await repo.crear(
    db,
    {
      proveedorId: input.proveedorId,
      fecha: input.fecha,
      numeroDocumento: input.numeroDocumento ?? null,
      notas: input.notas ?? null,
      total: items.reduce((t, i) => t + i.subtotal, 0),
      usuarioId: user.id,
    },
    items,
    cobertura,
  );
  const id = creada[0]?.id;
  if (id === undefined) throw new AppError('INTERNAL_ERROR', 'No se pudo crear la compra', 500);
  return obtener(db, id);
}

export async function anular(db: Db, id: number, motivo: string, user: AuthUser) {
  const [compra] = await repo.obtener(db, id);
  if (!compra) throw notFound('Compra');
  if (compra.estado !== 'registrada') {
    throw new AppError('CONFLICT', 'La compra ya está anulada', 409);
  }
  const lotes = await repo.lotesDeCompra(db, id);
  const usados = lotes.filter((l) => l.cantidadActual !== l.cantidadInicial);
  if (usados.length > 0) {
    throw new AppError(
      'COMPRA_CON_MOVIMIENTOS',
      'No se puede anular: parte del stock de esta compra ya se usó',
      409,
      { loteIds: usados.map((l) => l.id) },
    );
  }
  const [anulada] = await repo.anular(db, id, motivo, user.id);
  if (anulada.length === 0) {
    throw new AppError('CONFLICT', 'La compra cambió mientras se anulaba; reintenta', 409);
  }
  return obtener(db, id);
}
