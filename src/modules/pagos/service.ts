import { type PagoAnular, type PagoCreate, saldo } from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { obtener } from '../pedidos/service.ts';
import * as repo from './repo.ts';

const cambio = () =>
  new AppError('CONFLICT', 'El pedido cambió mientras se registraba el pago; reintenta', 409);

export async function registrar(db: Db, pedidoId: number, input: PagoCreate, user: AuthUser) {
  const [p] = await repo.pedidoParaPago(db, pedidoId);
  if (!p) throw notFound('Pedido');
  if (input.tipo === 'pago') {
    if (p.estado === 'cancelado') {
      throw new AppError('PEDIDO_CANCELADO', 'No se aceptan pagos en un pedido cancelado', 422);
    }
    const pendiente = saldo(p.total, p.totalPagado);
    if (input.monto > pendiente) {
      throw new AppError('PAGO_EXCEDE_SALDO', 'El pago supera el saldo del pedido', 422, {
        saldo: pendiente,
        monto: input.monto,
      });
    }
  } else if (input.monto > p.totalPagado) {
    throw new AppError('DEVOLUCION_EXCEDE_PAGADO', 'La devolución supera lo pagado', 422, {
      totalPagado: p.totalPagado,
      monto: input.monto,
    });
  }
  const [gate] = await repo.registrar(
    db,
    p,
    {
      tipo: input.tipo,
      metodo: input.metodo,
      monto: input.monto,
      referencia: input.referencia ?? null,
    },
    user.id,
  );
  if (gate.length === 0) throw cambio();
  return obtener(db, pedidoId, user);
}

export async function anular(db: Db, pagoId: number, input: PagoAnular, user: AuthUser) {
  const [pago] = await repo.pagoPorId(db, pagoId);
  if (!pago) throw notFound('Pago');
  if (pago.anulado) throw new AppError('CONFLICT', 'El pago ya está anulado', 409);
  const [p] = await repo.pedidoParaPago(db, pago.pedidoId);
  if (!p) throw notFound('Pedido');

  const nuevo = pago.tipo === 'pago' ? p.totalPagado - pago.monto : p.totalPagado + pago.monto;
  if (nuevo < 0 || nuevo > p.total || (pago.tipo === 'devolucion' && p.estado === 'cancelado')) {
    throw new AppError(
      'CONFLICT',
      'No se puede anular: el pagado resultante no es válido para el total actual del pedido',
      409,
      { total: p.total, totalPagado: p.totalPagado },
    );
  }
  const [gate] = await repo.anular(db, p, pagoId, nuevo, input.motivo, user.id);
  if (gate.length === 0) throw cambio();
  return obtener(db, p.id, user);
}

export async function cobranzas(db: Db) {
  const filas = await repo.conSaldo(db);
  const porCliente = new Map<
    number,
    {
      clienteId: number;
      nombre: string;
      telefono: string | null;
      pedidosCount: number;
      saldoTotal: number;
      masAntiguoAt: string;
      pedidos: {
        id: number;
        fecha: string;
        estado: string;
        total: number;
        pagado: number;
        saldo: number;
      }[];
    }
  >();
  for (const f of filas) {
    const s = saldo(f.total, f.totalPagado);
    let g = porCliente.get(f.clienteId);
    if (!g) {
      // Las filas vienen por fecha ascendente: el primero de cada cliente es el más antiguo.
      g = {
        clienteId: f.clienteId,
        nombre: f.nombre,
        telefono: f.telefono,
        pedidosCount: 0,
        saldoTotal: 0,
        masAntiguoAt: f.createdAt,
        pedidos: [],
      };
      porCliente.set(f.clienteId, g);
    }
    g.pedidosCount += 1;
    g.saldoTotal += s;
    g.pedidos.push({
      id: f.pedidoId,
      fecha: f.createdAt,
      estado: f.estado,
      total: f.total,
      pagado: f.totalPagado,
      saldo: s,
    });
  }
  return [...porCliente.values()].sort(
    (a, b) => b.saldoTotal - a.saldoTotal || a.clienteId - b.clienteId,
  );
}
