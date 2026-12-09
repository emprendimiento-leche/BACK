import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hoyLima, sumarDias } from '../src/contract/index.ts';
import { llamar, lote, sembrar } from './helpers.ts';

const ADMIN = { 'X-Dev-User': 'admin@leche.local' };
const VENTAS = { 'X-Dev-User': 'ventas@leche.local' };
const BODEGA = { 'X-Dev-User': 'almacen@leche.local' };
const RANGO = 'desde=2026-03-01&hasta=2026-03-07';
const json = async <T>(r: Response) => (await r.json()) as T;
const get = (ruta: string, headers = ADMIN) => llamar(`/reportes/${ruta}`, { headers });

type Ped = {
  id: number;
  tipo: string;
  estado: string;
  pagado: number;
  subtotal: number;
  desc: number;
  envio: number;
  creado: string;
  fin: string | null;
};

// Fechas en UTC; Lima = UTC-5. B finaliza a las 23:30 de Lima del 02-mar (ya es 03-mar en UTC) y
// D a las 23:59:59 del 07-mar; E cae justo en el límite (00:00 del 08-mar en Lima: fuera).
const PEDIDOS: Ped[] = [
  {
    id: 1,
    tipo: 'despacho',
    estado: 'entregado',
    pagado: 5500,
    subtotal: 5000,
    desc: 0,
    envio: 500,
    creado: '2026-03-02T13:00:00.000Z',
    fin: '2026-03-02T15:00:00.000Z',
  },
  {
    id: 2,
    tipo: 'mostrador',
    estado: 'entregado',
    pagado: 2500,
    subtotal: 2500,
    desc: 0,
    envio: 0,
    creado: '2026-03-03T04:30:00.000Z',
    fin: '2026-03-03T04:30:00.000Z',
  },
  {
    id: 3,
    tipo: 'retiro',
    estado: 'retirado',
    pagado: 3500,
    subtotal: 4100,
    desc: 100,
    envio: 0,
    creado: '2026-03-05T10:00:00.000Z',
    fin: '2026-03-05T14:00:00.000Z',
  },
  {
    id: 4,
    tipo: 'mostrador',
    estado: 'entregado',
    pagado: 0,
    subtotal: 800,
    desc: 0,
    envio: 0,
    creado: '2026-03-08T03:59:00.000Z',
    fin: '2026-03-08T04:59:59.000Z',
  },
  {
    id: 5,
    tipo: 'mostrador',
    estado: 'entregado',
    pagado: 0,
    subtotal: 2500,
    desc: 0,
    envio: 0,
    creado: '2026-03-08T05:00:00.000Z',
    fin: '2026-03-08T05:00:00.000Z',
  },
  {
    id: 6,
    tipo: 'mostrador',
    estado: 'entregado',
    pagado: 2500,
    subtotal: 2500,
    desc: 0,
    envio: 0,
    creado: '2026-02-25T14:00:00.000Z',
    fin: '2026-02-25T15:00:00.000Z',
  },
  {
    id: 7,
    tipo: 'despacho',
    estado: 'cancelado',
    pagado: 0,
    subtotal: 1500,
    desc: 0,
    envio: 0,
    creado: '2026-03-04T15:00:00.000Z',
    fin: null,
  },
  {
    id: 8,
    tipo: 'retiro',
    estado: 'pendiente',
    pagado: 0,
    subtotal: 1000,
    desc: 0,
    envio: 0,
    creado: '2026-03-06T15:00:00.000Z',
    fin: null,
  },
];

async function sembrarReportes() {
  await lote(1, 'Q-1', null, 20000, 1000); // lote 1: queso fresco, costo 10.00
  await lote(3, 'Y-1', null, 50000, 300); // lote 2: yogurt, costo 3.00 por litro
  await lote(2, 'A-VENCIDO', sumarDias(hoyLima(), -1), 1000, 500); // lote 3
  await lote(2, 'A-POR-VENCER', sumarDias(hoyLima(), 1), 1000, 500); // lote 4
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE movimientos_inventario SET created_at = '2026-03-01T15:00:00.000Z' WHERE lote_id IN (1, 2)",
    ),
    env.DB.prepare('UPDATE productos SET stock_minimo = 50000 WHERE id = 1'),
    env.DB.prepare("INSERT INTO proveedores (id, nombre) VALUES (1, 'Lácteos SAC'), (2, 'Otro')"),
    ...PEDIDOS.map((p) =>
      env.DB.prepare(
        `INSERT INTO pedidos (id, tipo_entrega, direccion_entrega, estado, estado_pago, subtotal, descuento, costo_envio,
          total, total_pagado, token_seguimiento, created_by, created_at, finalizado_at)
         VALUES (?, ?, 'Jr. Lima 1', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).bind(
        p.id,
        p.tipo,
        p.estado,
        p.pagado === 0
          ? 'pendiente'
          : p.pagado < p.subtotal - p.desc + p.envio
            ? 'parcial'
            : 'pagado',
        p.subtotal,
        p.desc,
        p.envio,
        p.subtotal - p.desc + p.envio,
        p.pagado,
        `tok-${p.id}`,
        p.creado,
        p.fin,
      ),
    ),
    // item(id, pedido, producto, nombre, unidad, cantidad, precio, subtotal)
    ...(
      [
        [1, 1, 1, 'Queso fresco', 'unidad', 2000, 2500, 5000],
        [2, 2, 1, 'Queso fresco', 'unidad', 1000, 2500, 2500],
        [3, 3, 1, 'Queso fresco', 'unidad', 1000, 2500, 2500],
        [4, 3, 3, 'Yogurt fresa', 'litro', 2000, 800, 1600],
        [5, 4, 3, 'Yogurt fresa', 'litro', 1000, 800, 800],
        [6, 5, 1, 'Queso fresco', 'unidad', 1000, 2500, 2500],
        [7, 6, 1, 'Queso fresco', 'unidad', 1000, 2500, 2500],
      ] as const
    ).map((i) =>
      env.DB.prepare(
        'INSERT INTO pedido_items (id, pedido_id, producto_id, nombre_producto, unidad, cantidad, precio_unitario, subtotal) VALUES (?,?,?,?,?,?,?,?)',
      ).bind(...i),
    ),
    // lotes consumidos (item, lote, cantidad, costo)
    ...(
      [
        [1, 1, 2000, 1000],
        [2, 1, 1000, 1000],
        [3, 1, 1000, 1000],
        [4, 2, 2000, 300],
        [5, 2, 1000, 300],
        [6, 1, 1000, 1000],
        [7, 1, 1000, 1000],
      ] as const
    ).map((i) =>
      env.DB.prepare(
        'INSERT INTO pedido_item_lotes (pedido_item_id, lote_id, cantidad, costo_unitario) VALUES (?,?,?,?)',
      ).bind(...i),
    ),
    // eventos: creación, confirmado y entrega (solo pedidos 1, 3 y 4)
    ...(
      [
        [1, null, 'pendiente', '2026-03-02T13:00:00.000Z'],
        [1, 'pendiente', 'confirmado', '2026-03-02T13:30:00.000Z'],
        [1, 'enviado', 'entregado', '2026-03-02T15:00:00.000Z'],
        [3, null, 'pendiente', '2026-03-05T10:00:00.000Z'],
        [3, 'pendiente', 'confirmado', '2026-03-05T11:00:00.000Z'],
        [3, 'listo_retiro', 'retirado', '2026-03-05T14:00:00.000Z'],
        [4, null, 'pendiente', '2026-03-08T03:59:00.000Z'],
        [4, 'pendiente', 'entregado', '2026-03-08T04:59:00.000Z'],
      ] as const
    ).map(([pid, ant, nuevo, t]) =>
      env.DB.prepare(
        'INSERT INTO pedido_eventos (pedido_id, estado_anterior, estado_nuevo, usuario_id, created_at) VALUES (?,?,?,1,?)',
      ).bind(pid, ant, nuevo, t),
    ),
    // pagos (pedido, tipo, metodo, monto, anulado, created_at)
    ...(
      [
        [1, 'pago', 'efectivo', 3000, 0, '2026-03-02T15:00:00.000Z'],
        [1, 'pago', 'yape', 2500, 0, '2026-03-02T15:01:00.000Z'],
        [2, 'pago', 'plin', 2500, 0, '2026-03-03T04:30:00.000Z'], // 23:30 del 02 en Lima
        [3, 'pago', 'efectivo', 4000, 0, '2026-03-05T14:00:00.000Z'],
        [3, 'devolucion', 'efectivo', 500, 0, '2026-03-06T15:00:00.000Z'],
        [4, 'pago', 'yape', 999, 1, '2026-03-04T15:00:00.000Z'], // anulado: no cuenta
        [6, 'pago', 'efectivo', 2500, 0, '2026-02-25T15:00:00.000Z'], // período anterior
      ] as const
    ).map(([pid, tipo, metodo, monto, anulado, t]) =>
      env.DB.prepare(
        `INSERT INTO pagos (pedido_id, tipo, metodo, monto, anulado, motivo_anulacion, usuario_id, created_at)
         VALUES (?,?,?,?,?,?,1,?)`,
      ).bind(pid, tipo, metodo, monto, anulado, anulado ? 'error' : null, t),
    ),
    // mermas (producto, lote, cantidad, costo, motivo)
    env.DB.prepare(
      `INSERT INTO movimientos_inventario (producto_id, lote_id, tipo, cantidad, costo_unitario, referencia_tipo, motivo, usuario_id, created_at)
       VALUES (1, 1, 'merma', -1000, 1000, 'manual', 'vencido', 1, '2026-03-03T15:00:00.000Z'),
              (3, 2, 'merma', -2500, 300, 'manual', 'derrame', 1, '2026-03-04T15:00:00.000Z'),
              (3, 2, 'merma', -1000, 300, 'manual', 'derrame', 1, '2026-04-04T15:00:00.000Z')`,
    ),
    // compras
    env.DB.prepare(
      `INSERT INTO compras (id, proveedor_id, fecha, total, estado, motivo_anulacion, usuario_id) VALUES
        (1, 1, '2026-03-04', 20000, 'registrada', NULL, 1),
        (2, 1, '2026-03-06', 12000, 'registrada', NULL, 1),
        (3, 1, '2026-03-05', 5000, 'anulada', 'error', 1),
        (4, 2, '2026-02-20', 9000, 'registrada', NULL, 1)`,
    ),
    env.DB.prepare(
      `INSERT INTO compra_items (compra_id, producto_id, cantidad, costo_unitario, subtotal, codigo_lote) VALUES
        (1, 1, 20000, 1000, 20000, 'C1'), (2, 1, 10000, 1200, 12000, 'C2'),
        (3, 1, 5000, 1000, 5000, 'C3'), (4, 1, 9000, 1000, 9000, 'C4')`,
    ),
  ]);
}

beforeEach(async () => {
  await sembrar();
  await sembrarReportes();
});

type Serie = {
  periodo: string;
  pedidos: number;
  ventas: number;
  descuentos: number;
  envios: number;
  costo?: number;
  margen?: number;
  porTipo: Record<string, { pedidos: number; ventas: number }>;
};

describe('validación y permisos', () => {
  it('rango de más de 366 días da 400; de exactamente 366 pasa', async () => {
    expect((await get('ventas?desde=2025-01-01&hasta=2026-03-01')).status).toBe(400);
    expect((await get('ventas?desde=2025-03-01&hasta=2026-03-01')).status).toBe(200);
    expect((await get('ventas?desde=2025-03-01&hasta=2026-03-02')).status).toBe(400);
  });
  it.each([
    'desde=2026-03-05&hasta=2026-03-01',
    'desde=2026-02-30&hasta=2026-03-01',
    'desde=2026-03-01',
  ])('400 con %s', async (qs) => expect((await get(`resumen?${qs}`)).status).toBe(400));
  it('bodega no accede a los reportes comerciales y sí a inventario', async () => {
    for (const r of ['resumen', 'ventas', 'productos', 'cobros', 'pedidos'])
      expect((await get(`${r}?${RANGO}`, BODEGA)).status).toBe(403);
    expect((await get(`inventario?${RANGO}`, BODEGA)).status).toBe(200);
  });
  it('ventas no accede a inventario', async () => {
    expect((await get(`inventario?${RANGO}`, VENTAS)).status).toBe(403);
  });
});

describe('GET /reportes/ventas', () => {
  it('serie diaria con ceros, borde de Lima y desglose por tipo', async () => {
    const b = await json<{ serie: Serie[]; totales: Serie & { ticketPromedio: number } }>(
      await get(`ventas?${RANGO}&agrupar=dia`),
    );
    expect(b.serie.map((s) => s.periodo)).toEqual([
      '2026-03-01',
      '2026-03-02',
      '2026-03-03',
      '2026-03-04',
      '2026-03-05',
      '2026-03-06',
      '2026-03-07',
    ]);
    expect(b.serie.map((s) => s.ventas)).toEqual([0, 8000, 0, 0, 4000, 0, 800]);
    const d2 = b.serie[1];
    expect(d2).toMatchObject({ pedidos: 2, envios: 500, descuentos: 0, costo: 3000, margen: 5000 });
    expect(d2?.porTipo).toEqual({
      despacho: { pedidos: 1, ventas: 5500 },
      retiro: { pedidos: 0, ventas: 0 },
      mostrador: { pedidos: 1, ventas: 2500 },
    });
    expect(b.serie[4]).toMatchObject({ descuentos: 100, costo: 1600, margen: 2400 });
    expect(b.totales).toMatchObject({
      pedidos: 4,
      ventas: 12800,
      ticketPromedio: 3200,
      costo: 4900,
      margen: 7900,
    });
  });

  it('semana (lunes) y mes', async () => {
    const s = await json<{ serie: Serie[] }>(await get(`ventas?${RANGO}&agrupar=semana`));
    expect(s.serie.map((x) => [x.periodo, x.ventas])).toEqual([
      ['2026-02-23', 0],
      ['2026-03-02', 12800],
    ]);
    const m = await json<{ serie: Serie[] }>(
      await get(`ventas?desde=2026-02-01&hasta=2026-04-30&agrupar=mes`),
    );
    expect(m.serie.map((x) => [x.periodo, x.ventas])).toEqual([
      ['2026-02-01', 2500],
      ['2026-03-01', 15300],
      ['2026-04-01', 0],
    ]);
  });

  it('el rol ventas no recibe costo ni margen', async () => {
    const r = await get(`ventas?${RANGO}`, VENTAS);
    expect(r.status).toBe(200);
    const texto = await r.text();
    expect(texto).not.toMatch(/costo"|margen/);
    expect(texto).toContain('"envios"');
  });
});

describe('GET /reportes/resumen', () => {
  it('período, período anterior, por cobrar, abiertos y alertas', async () => {
    const b = await json<{
      periodo: Record<string, number | string>;
      anterior: Record<string, number | string>;
      unidades: { productoId: number; cantidad: number; cantidadAnterior: number }[];
      porCobrar: number;
      pedidosAbiertos: Record<string, number>;
      alertas: {
        lotesPorVencer: number;
        lotesVencidos: number;
        bajoMinimo: { productoId: number }[];
      };
    }>(await get(`resumen?${RANGO}`));
    expect(b.periodo).toMatchObject({
      ventas: 12800,
      pedidos: 4,
      ticketPromedio: 3200,
      cobradoNeto: 11500,
      costo: 4900,
      margen: 7900,
    });
    expect(b.anterior).toMatchObject({
      desde: '2026-02-22',
      hasta: '2026-02-28',
      ventas: 2500,
      pedidos: 1,
      ticketPromedio: 2500,
      cobradoNeto: 2500,
      costo: 1000,
      margen: 1500,
    });
    expect(b.unidades).toContainEqual({
      productoId: 1,
      nombre: 'Queso fresco',
      unidad: 'unidad',
      cantidad: 4000,
      cantidadAnterior: 1000,
    });
    // saldos: pedido 3 (500) + 4 (800) + 5 (2500) + 8 (1000); el cancelado no cuenta
    expect(b.porCobrar).toBe(4800);
    expect(b.pedidosAbiertos).toMatchObject({ pendiente: 1, confirmado: 0 });
    expect(b.alertas.lotesVencidos).toBe(1);
    expect(b.alertas.lotesPorVencer).toBe(1);
    expect(b.alertas.bajoMinimo.map((x) => x.productoId)).toContain(1);
  });

  it('ventas no recibe costo ni margen', async () => {
    const texto = await (await get(`resumen?${RANGO}`, VENTAS)).text();
    expect(texto).toContain('"ventas":12800');
    expect(texto).not.toMatch(/"costo"|"margen"/);
  });
});

describe('GET /reportes/productos', () => {
  it('cantidad, ingreso, porcentaje y (admin) costo y margen', async () => {
    const b = await json<{
      totalIngreso: number;
      productos: {
        productoId: number;
        cantidad: number;
        ingreso: number;
        porcentaje: number;
        costo?: number;
        margen?: number;
      }[];
    }>(await get(`productos?${RANGO}`));
    expect(b.totalIngreso).toBe(12400);
    expect(b.productos[0]).toMatchObject({
      productoId: 1,
      cantidad: 4000,
      ingreso: 10000,
      porcentaje: 80.6,
      costo: 4000,
      margen: 6000,
    });
    expect(b.productos[1]).toMatchObject({
      productoId: 3,
      cantidad: 3000,
      ingreso: 2400,
      porcentaje: 19.4,
      costo: 900,
      margen: 1500,
    });
  });
  it('ventas no recibe costo ni margen', async () => {
    expect(await (await get(`productos?${RANGO}`, VENTAS)).text()).not.toMatch(/"costo"|"margen"/);
  });
});

describe('GET /reportes/cobros', () => {
  it('caja por método y día; descuenta devoluciones y omite anulados', async () => {
    const b = await json<{
      serie: { periodo: string; neto: number; metodos: Record<string, number> }[];
      porMetodo: Record<string, { cobrado: number; devuelto: number; neto: number }>;
      totales: { cobrado: number; devuelto: number; neto: number };
    }>(await get(`cobros?${RANGO}&agrupar=dia`));
    expect(b.serie).toHaveLength(7);
    // el pago de las 04:30Z es del 02 en Lima
    expect(b.serie[1]).toMatchObject({
      periodo: '2026-03-02',
      neto: 8000,
      metodos: { efectivo: 3000, yape: 2500, plin: 2500 },
    });
    expect(b.serie[2]?.neto).toBe(0);
    expect(b.serie[5]).toMatchObject({ periodo: '2026-03-06', neto: -500 });
    expect(b.porMetodo.efectivo).toEqual({ cobrado: 7000, devuelto: 500, neto: 6500 });
    expect(b.porMetodo.yape?.neto).toBe(2500);
    expect(b.totales).toEqual({ cobrado: 12000, devuelto: 500, neto: 11500 });
  });
});

describe('GET /reportes/pedidos', () => {
  it('conteos por estado y tipo, cancelados y tiempos en horas', async () => {
    const b = await json<{
      total: number;
      cancelados: number;
      porEstado: Record<string, number>;
      porTipo: Record<string, number>;
      tiemposHoras: Record<
        string,
        { entregados: number; creacionAEntrega: number | null; confirmadoAEntrega: number | null }
      >;
    }>(await get(`pedidos?${RANGO}`));
    expect(b.total).toBe(6);
    expect(b.cancelados).toBe(1);
    expect(b.porEstado).toEqual({ entregado: 3, retirado: 1, cancelado: 1, pendiente: 1 });
    expect(b.porTipo).toEqual({ despacho: 2, retiro: 2, mostrador: 2 });
    expect(b.tiemposHoras.despacho).toEqual({
      entregados: 1,
      creacionAEntrega: 2,
      confirmadoAEntrega: 1.5,
    });
    expect(b.tiemposHoras.retiro).toEqual({
      entregados: 1,
      creacionAEntrega: 4,
      confirmadoAEntrega: 3,
    });
    expect(b.tiemposHoras.mostrador).toEqual({
      entregados: 1,
      creacionAEntrega: 1,
      confirmadoAEntrega: null,
    });
  });
});

describe('GET /reportes/inventario', () => {
  it('mermas, ajustes, compras por proveedor y stock valorizado', async () => {
    const b = await json<{
      mermas: {
        items: { productoId: number; motivo: string; cantidad: number; valor: number }[];
        totalValor: number;
      };
      ajustes: { items: { productoId: number; cantidad: number; valor: number }[] };
      compras: {
        total: number;
        proveedores: {
          proveedorId: number;
          compras: number;
          total: number;
          productos: { cantidad: number; importe: number; costoPromedio: number }[];
        }[];
      };
      stockValorizado: { total: number };
    }>(await get(`inventario?${RANGO}`, BODEGA));
    expect(b.mermas.items).toEqual([
      expect.objectContaining({ productoId: 1, motivo: 'vencido', cantidad: 1000, valor: 1000 }),
      expect.objectContaining({ productoId: 3, motivo: 'derrame', cantidad: 2500, valor: 750 }),
    ]);
    expect(b.mermas.totalValor).toBe(1750);
    expect(b.ajustes.items).toEqual([
      expect.objectContaining({ productoId: 1, cantidad: 20000, valor: 20000 }),
      expect.objectContaining({ productoId: 3, cantidad: 50000, valor: 15000 }),
    ]);
    expect(b.compras.total).toBe(32000);
    expect(b.compras.proveedores).toHaveLength(1);
    expect(b.compras.proveedores[0]).toMatchObject({ proveedorId: 1, compras: 2, total: 32000 });
    expect(b.compras.proveedores[0]?.productos[0]).toEqual(
      expect.objectContaining({ cantidad: 30000, importe: 32000, costoPromedio: 1067 }),
    );
    // 20 u × 10.00 + 50 L × 3.00 + 1 u × 5.00 (el lote vencido no cuenta)
    expect(b.stockValorizado.total).toBe(20000 + 15000 + 500);
  });
});
