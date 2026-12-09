import { sql } from 'drizzle-orm';
import type { Db } from '../../env.ts';

type FilaPedido = {
  id: number;
  tipo: string;
  estado: string;
  fechaCompromiso: string | null;
  total: number;
  totalPagado: number;
  items: string; // JSON: [{ n, u, c }]
};

/** Solo columnas no personales: no se une `clientes` ni se leen notas, costos ni pagos. */
export async function pedidoPorToken(db: Db, token: string): Promise<FilaPedido | undefined> {
  const [p] = await db.all<FilaPedido>(sql`
    SELECT p.id, p.tipo_entrega AS tipo, p.estado, p.fecha_compromiso AS fechaCompromiso,
      p.total, p.total_pagado AS totalPagado,
      (SELECT json_group_array(json_object('n', n, 'u', u, 'c', c))
         FROM (SELECT nombre_producto AS n, unidad AS u, cantidad AS c
               FROM pedido_items WHERE pedido_id = p.id ORDER BY id)) AS items
    FROM pedidos p WHERE p.token_seguimiento = ${token} LIMIT 1`);
  return p;
}

export function eventos(db: Db, pedidoId: number): Promise<{ estado: string; fecha: string }[]> {
  return db.all<{ estado: string; fecha: string }>(sql`
    SELECT estado_nuevo AS estado, created_at AS fecha
    FROM pedido_eventos WHERE pedido_id = ${pedidoId} ORDER BY id`);
}
