import { ESTADO_LABEL, type EstadoPedido, saldo } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { notFound } from '../../lib/errors.ts';
import { resumenDeItems } from '../../lib/resumen.ts';
import * as configuracion from '../configuracion/service.ts';
import * as repo from './repo.ts';

const TOKEN = /^[0-9a-f]{24}$/;

/** Vista pública mínima: sin datos del cliente, notas, costos ni detalle de pagos. */
export async function seguimiento(db: Db, token: string) {
  // Mismo 404 para formato inválido e inexistente: no revela si un token existió.
  if (!TOKEN.test(token)) throw notFound('Pedido');
  const p = await repo.pedidoPorToken(db, token);
  if (!p) throw notFound('Pedido');
  const [eventos, config] = await Promise.all([repo.eventos(db, p.id), configuracion.obtener(db)]);
  const estado = p.estado as EstadoPedido;
  return {
    pedido: p.id,
    tipo: p.tipo,
    estado,
    estadoLabel: ESTADO_LABEL[estado],
    fechaCompromiso: p.fechaCompromiso,
    total: p.total,
    saldo: saldo(p.total, p.totalPagado),
    resumen: resumenDeItems(p.items).resumen,
    eventos,
    negocio: {
      nombre: config.nombre_negocio ?? '',
      telefono: config.telefono_negocio || null,
    },
  };
}
