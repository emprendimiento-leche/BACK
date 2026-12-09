import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { llamar, sembrar } from './helpers.ts';

const ADMIN = { 'X-Dev-User': 'admin@leche.local' };
const VENTAS = { 'X-Dev-User': 'ventas@leche.local' };
const BODEGA = { 'X-Dev-User': 'almacen@leche.local' };

type Serie = {
  productos: { productoId: number; nombre: string; unidad: string }[];
  serie: {
    periodo: string;
    desde: string;
    hasta: string;
    cantidades: Record<string, number>;
  }[];
};
const get = async (q: string, headers = ADMIN) =>
  (await (await llamar(`/reportes/productos/serie?${q}`, { headers })).json()) as Serie;

function pedido(
  id: number,
  estado: string,
  fin: string | null,
  items: [number, string, string, number][],
) {
  return [
    env.DB.prepare(
      `INSERT INTO pedidos (id, tipo_entrega, estado, estado_pago, subtotal, total, token_seguimiento, created_by, created_at, finalizado_at)
       VALUES (?, 'mostrador', ?, 'pendiente', 1000, 1000, ?, 1, '2026-02-20T15:00:00.000Z', ?)`,
    ).bind(id, estado, `tok-${id}`, fin),
    ...items.map(([producto, nombre, unidad, cantidad]) =>
      env.DB.prepare(
        'INSERT INTO pedido_items (pedido_id, producto_id, nombre_producto, unidad, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?,100,100)',
      ).bind(id, producto, nombre, unidad, cantidad),
    ),
  ];
}

// 2026-03-02 es lunes. Lima = UTC-5.
beforeEach(async () => {
  await sembrar();
  await env.DB.batch([
    env.DB.prepare('UPDATE productos SET activo = 0 WHERE id = 2'), // inactivo con ventas
    // Domingo 1-mar 23:59 de Lima (ya es 2-mar en UTC): pertenece a la semana del 23-feb.
    ...pedido(1, 'entregado', '2026-03-02T04:59:00.000Z', [
      [1, 'Queso fresco', 'unidad', 2000],
      [2, 'Queso andino', 'unidad', 1000],
    ]),
    // Lunes 2-mar 23:30 de Lima (ya es 3-mar en UTC): día 2, semana del 2-mar.
    ...pedido(2, 'retirado', '2026-03-03T04:30:00.000Z', [
      [1, 'Queso fresco', 'unidad', 3000],
      [3, 'Yogurt fresa', 'litro', 1500],
    ]),
    // No cuentan: cancelado y sin finalizar.
    ...pedido(3, 'cancelado', null, [[1, 'Queso fresco', 'unidad', 9000]]),
    ...pedido(4, 'confirmado', null, [[1, 'Queso fresco', 'unidad', 9000]]),
  ]);
});

describe('GET /reportes/productos/serie', () => {
  it('semanas con lunes como inicio, ceros incluidos e inactivos con ventas', async () => {
    const r = await get('desde=2026-02-23&hasta=2026-03-15');
    expect(r.productos.map((p) => p.productoId)).toEqual([1, 3, 2]); // por total desc: 5000, 1500, 1000
    expect(r.productos[2]).toEqual({ productoId: 2, nombre: 'Queso andino', unidad: 'unidad' });
    expect(r.serie.map((s) => [s.periodo, s.desde, s.hasta])).toEqual([
      ['2026-02-23', '2026-02-23', '2026-03-01'],
      ['2026-03-02', '2026-03-02', '2026-03-08'],
      ['2026-03-09', '2026-03-09', '2026-03-15'],
    ]);
    expect(r.serie.map((s) => s.cantidades)).toEqual([
      { '1': 2000, '3': 0, '2': 1000 },
      { '1': 3000, '3': 1500, '2': 0 },
      { '1': 0, '3': 0, '2': 0 }, // semana sin venta: ceros
    ]);
  });

  it('agrupa por semana por defecto y recorta los extremos al rango', async () => {
    const r = await get('desde=2026-02-25&hasta=2026-03-04');
    expect(r.serie.map((s) => [s.periodo, s.desde, s.hasta])).toEqual([
      ['2026-02-23', '2026-02-25', '2026-03-01'],
      ['2026-03-02', '2026-03-02', '2026-03-04'],
    ]);
  });

  it('una venta a las 23:30 de Lima cae en su día, no en el día UTC', async () => {
    const r = await get('desde=2026-03-01&hasta=2026-03-03&agrupar=dia');
    expect(r.serie.map((s) => [s.periodo, s.cantidades['1']])).toEqual([
      ['2026-03-01', 2000],
      ['2026-03-02', 3000],
      ['2026-03-03', 0],
    ]);
  });

  it('por mes y sin ventas en el rango: productos vacío y períodos en cero', async () => {
    const m = await get('desde=2026-03-01&hasta=2026-03-31&agrupar=mes');
    expect(m.serie).toHaveLength(1);
    expect(m.serie[0]?.cantidades['1']).toBe(5000);
    const vacio = await get('desde=2026-01-05&hasta=2026-01-18');
    expect(vacio.productos).toEqual([]);
    expect(vacio.serie.map((s) => s.cantidades)).toEqual([{}, {}]);
  });

  it('roles y validación', async () => {
    expect(
      (
        await llamar('/reportes/productos/serie?desde=2026-03-01&hasta=2026-03-07', {
          headers: VENTAS,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await llamar('/reportes/productos/serie?desde=2026-03-01&hasta=2026-03-07', {
          headers: BODEGA,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await llamar('/reportes/productos/serie?desde=2026-03-08&hasta=2026-03-07', {
          headers: ADMIN,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await llamar('/reportes/productos/serie?desde=2026-03-01&hasta=2026-03-07&agrupar=año', {
          headers: ADMIN,
        })
      ).status,
    ).toBe(400);
  });
});
