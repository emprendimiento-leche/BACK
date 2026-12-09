import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hoyLima, sumarDias } from '../src/contract/index.ts';
import { createDb } from '../src/lib/db.ts';
import { crearMostrador } from '../src/modules/pedidos/repo.ts';
import { llamar, lote, sembrar } from './helpers.ts';

const hoy = hoyLima();
const ADMIN = 'admin@leche.local';
const VENTAS = 'ventas@leche.local';
const BODEGA = 'almacen@leche.local';
const como = (email: string) => ({ 'X-Dev-User': email });

beforeEach(async () => {
  await sembrar();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO clientes (nombre, telefono) VALUES ('Rosa Quispe','999111222'),('Luis Soto','988777666')",
    ),
  ]);
  await lote(1, 'Q-1', sumarDias(hoy, 7), 5000, 1000); // queso fresco: 5 u, costo 10.00
});

type Err = { error: { code: string; details: Record<string, unknown> | null } };
type PedidoR = {
  id: number;
  estado: string;
  estadoPago: string;
  total: number;
  totalPagado: number;
  saldo: number;
  costo?: number;
  margen?: number;
  pagos: {
    id: number;
    tipo: string;
    monto: number;
    metodo: string;
    usuarioNombre: string;
    anulado: boolean;
    anuladoPorNombre: string | null;
  }[];
  items: { lotes: { codigoLote: string; cantidad: number }[] }[];
};

const json = async <T>(r: Response) => (await r.json()) as T;
const num = async (sql: string) => ((await env.DB.prepare(sql).first()) as { n: number }).n;

/** Pedido de retiro (cliente 1) de `u` unidades de queso fresco (2500 c/u). */
async function pedido(u = 2, extra: Record<string, unknown> = {}) {
  const r = await llamar('/pedidos', {
    method: 'POST',
    headers: como(ADMIN),
    json: {
      tipoEntrega: 'retiro',
      clienteId: 1,
      items: [{ productoId: 1, cantidad: u * 1000 }],
      ...extra,
    },
  });
  expect(r.status).toBe(201);
  return (await json<PedidoR>(r)).id;
}
const pagar = (id: number, monto: number, extra: Record<string, unknown> = {}, email = ADMIN) =>
  llamar(`/pedidos/${id}/pagos`, {
    method: 'POST',
    headers: como(email),
    json: { tipo: 'pago', metodo: 'yape', monto, ...extra },
  });
const devolver = (id: number, monto: number, email = ADMIN) =>
  pagar(id, monto, { tipo: 'devolucion', metodo: 'efectivo' }, email);
const anular = (pagoId: number, motivo = 'Error de digitación', email = ADMIN) =>
  llamar(`/pagos/${pagoId}/anular`, { method: 'POST', headers: como(email), json: { motivo } });
const ver = async (id: number, email = ADMIN) =>
  json<PedidoR>(await llamar(`/pedidos/${id}`, { headers: como(email) }));
const estado = (id: number, est: string) =>
  llamar(`/pedidos/${id}/estado`, { method: 'POST', headers: como(ADMIN), json: { estado: est } });

/** Invariante: total_pagado de cada pedido = Σ pagos − Σ devoluciones no anulados. */
async function invariante() {
  const r = await env.DB.prepare(
    `SELECT p.id FROM pedidos p WHERE p.total_pagado <> COALESCE((SELECT SUM(CASE g.tipo
       WHEN 'pago' THEN g.monto ELSE -g.monto END) FROM pagos g
       WHERE g.pedido_id = p.id AND g.anulado = 0), 0)`,
  ).all();
  expect(r.results).toEqual([]);
}

describe('pagos', () => {
  it('pago parcial y luego el resto dejan el pedido pagado; pagar de más da 422', async () => {
    const id = await pedido(); // total 5000
    const r1 = await pagar(id, 2000, { referencia: 'OP-1' });
    expect(r1.status).toBe(201);
    const p1 = await json<PedidoR>(r1);
    expect(p1).toMatchObject({ estadoPago: 'parcial', totalPagado: 2000, saldo: 3000 });
    expect(p1.pagos[0]).toMatchObject({ usuarioNombre: 'Admin', metodo: 'yape', anulado: false });
    await invariante();

    const exceso = await pagar(id, 3001);
    expect(exceso.status).toBe(422);
    expect((await json<Err>(exceso)).error).toMatchObject({
      code: 'PAGO_EXCEDE_SALDO',
      details: { saldo: 3000 },
    });

    const p2 = await json<PedidoR>(await pagar(id, 3000, { metodo: 'efectivo' }, VENTAS));
    expect(p2).toMatchObject({ estadoPago: 'pagado', totalPagado: 5000, saldo: 0 });
    expect((await pagar(id, 1)).status).toBe(422);
    await invariante();
  });

  it('bodega no puede registrar pagos; pedido inexistente da 404; cancelado da 422', async () => {
    const id = await pedido();
    expect((await pagar(id, 100, {}, BODEGA)).status).toBe(403);
    expect((await pagar(999, 100)).status).toBe(404);
    await estado(id, 'cancelado');
    const r = await pagar(id, 100);
    expect(r.status).toBe(422);
    expect((await json<Err>(r)).error.code).toBe('PEDIDO_CANCELADO');
  });

  it('devolver más de lo pagado da 422; devolver baja el estado', async () => {
    const id = await pedido();
    await pagar(id, 5000);
    const r = await devolver(id, 5001);
    expect(r.status).toBe(422);
    expect((await json<Err>(r)).error.code).toBe('DEVOLUCION_EXCEDE_PAGADO');
    const ok = await json<PedidoR>(await devolver(id, 1500, VENTAS));
    expect(ok).toMatchObject({ estadoPago: 'parcial', totalPagado: 3500, saldo: 1500 });
    await invariante();
  });

  it('anular un pago recalcula; solo admin; requiere motivo', async () => {
    const id = await pedido();
    const a = (await json<PedidoR>(await pagar(id, 2000))).pagos[0]?.id ?? 0;
    await pagar(id, 3000);
    expect((await anular(a, 'x')).status).toBe(400);
    expect((await anular(a, 'Error de digitación', VENTAS)).status).toBe(403);
    const r = await json<PedidoR>(await anular(a));
    expect(r).toMatchObject({ estadoPago: 'parcial', totalPagado: 3000, saldo: 2000 });
    expect(r.pagos.find((p) => p.id === a)).toMatchObject({
      anulado: true,
      anuladoPorNombre: 'Admin',
    });
    expect((await anular(a)).status).toBe(409); // ya anulado
    expect((await anular(9999)).status).toBe(404);
    await invariante();
  });

  it('anular una devolución que haría pagar más que el total (pedido editado) da 409', async () => {
    const id = await pedido(); // 5000
    await pagar(id, 5000);
    const d = (await json<PedidoR>(await devolver(id, 2000))).pagos.find(
      (p) => p.tipo === 'devolucion',
    )?.id;
    // Se edita el pedido a 3000 (≥ pagado 3000).
    const ed = await llamar(`/pedidos/${id}`, {
      method: 'PATCH',
      headers: como(ADMIN),
      json: {
        tipoEntrega: 'retiro',
        clienteId: 1,
        items: [{ productoId: 1, cantidad: 2000, descuento: 2000 }],
      },
    });
    expect(ed.status).toBe(200);
    expect((await ver(id)).total).toBe(3000);
    expect((await anular(d ?? 0)).status).toBe(409);
    await invariante();
  });

  it('cancelar con pagos da 409; tras devolver todo, cancelar funciona', async () => {
    const id = await pedido();
    await pagar(id, 1000);
    const r = await estado(id, 'cancelado');
    expect(r.status).toBe(409);
    expect((await json<Err>(r)).error).toMatchObject({ code: 'PEDIDO_CON_PAGOS' });
    await devolver(id, 1000);
    expect((await estado(id, 'cancelado')).status).toBe(200);
    expect((await ver(id)).estadoPago).toBe('pendiente');
    await invariante();
  });

  it('editar un pendiente por debajo de lo pagado da 409; si no, recalcula estado_pago', async () => {
    const id = await pedido(2); // 5000
    await pagar(id, 4000);
    const editar = (u: number) =>
      llamar(`/pedidos/${id}`, {
        method: 'PATCH',
        headers: como(ADMIN),
        json: {
          tipoEntrega: 'retiro',
          clienteId: 1,
          items: [{ productoId: 1, cantidad: u * 1000 }],
        },
      });
    const bajo = await editar(1); // 2500 < 4000
    expect(bajo.status).toBe(409);
    expect((await json<Err>(bajo)).error.code).toBe('TOTAL_MENOR_QUE_PAGADO');
    expect((await editar(3)).status).toBe(200); // 7500 > 4000
    expect(await ver(id)).toMatchObject({ total: 7500, estadoPago: 'parcial', saldo: 3500 });
    expect((await editar(2)).status).toBe(200); // 5000 > 4000
    expect((await ver(id)).estadoPago).toBe('parcial');
    await pagar(id, 1000);
    expect((await ver(id)).estadoPago).toBe('pagado');
    await invariante();
  });
});

describe('venta de mostrador', () => {
  const mostrador = (json: Record<string, unknown>, email = ADMIN) =>
    llamar('/pedidos/mostrador', { method: 'POST', headers: como(email), json });

  it('sin cliente y con pago completo: entregado/pagado y descuenta por FEFO', async () => {
    await lote(1, 'Q-0', sumarDias(hoy, 3), 2000, 900); // vence antes que Q-1
    const r = await mostrador({
      items: [{ productoId: 1, cantidad: 3000 }],
      pagos: [
        { metodo: 'efectivo', monto: 5000 },
        { metodo: 'yape', monto: 2500, referencia: 'Y-77' },
      ],
    });
    expect(r.status).toBe(201);
    const p = await json<PedidoR & { tipoEntrega: string; clienteId: number | null }>(r);
    expect(p).toMatchObject({
      tipoEntrega: 'mostrador',
      clienteId: null,
      estado: 'entregado',
      estadoPago: 'pagado',
      total: 7500,
      totalPagado: 7500,
      saldo: 0,
    });
    expect(p.items[0]?.lotes).toEqual([
      expect.objectContaining({ codigoLote: 'Q-0', cantidad: 2000 }),
      expect.objectContaining({ codigoLote: 'Q-1', cantidad: 1000 }),
    ]);
    expect(await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Q-0'")).toBe(0);
    expect(await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Q-1'")).toBe(
      4000,
    );
    expect(
      await num("SELECT COUNT(*) AS n FROM movimientos_inventario WHERE tipo = 'salida_venta'"),
    ).toBe(2);
    expect(await num('SELECT COUNT(*) AS n FROM pagos')).toBe(2);
    const ev = await env.DB.prepare(
      'SELECT estado_anterior AS a, estado_nuevo AS n FROM pedido_eventos WHERE pedido_id = ?',
    )
      .bind(p.id)
      .all();
    expect(ev.results).toEqual([{ a: null, n: 'entregado' }]);
    expect(
      await num(
        `SELECT COUNT(*) AS n FROM pedidos WHERE id = ${p.id} AND finalizado_at IS NOT NULL`,
      ),
    ).toBe(1);
    await invariante();
  });

  it('sin cliente y con pago incompleto o excedido da 422 y no crea nada', async () => {
    const item = [{ productoId: 1, cantidad: 1000 }];
    const incompleto = await mostrador({
      items: item,
      pagos: [{ metodo: 'efectivo', monto: 1000 }],
    });
    expect(incompleto.status).toBe(422);
    expect((await json<Err>(incompleto)).error.code).toBe('PAGO_INCOMPLETO');
    expect((await mostrador({ items: item })).status).toBe(422);
    const exceso = await mostrador({
      clienteId: 1,
      items: item,
      pagos: [{ metodo: 'efectivo', monto: 2501 }],
    });
    expect(exceso.status).toBe(422);
    expect(await num('SELECT COUNT(*) AS n FROM pedidos')).toBe(0);
    expect(await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Q-1'")).toBe(
      5000,
    );
  });

  it('con cliente y sin pagos queda pendiente de pago, con saldo en el cliente', async () => {
    const r = await mostrador({ clienteId: 1, items: [{ productoId: 1, cantidad: 2000 }] });
    expect(r.status).toBe(201);
    expect(await json<PedidoR>(r)).toMatchObject({
      estado: 'entregado',
      estadoPago: 'pendiente',
      totalPagado: 0,
      saldo: 5000,
    });
    const c = await json<{ saldo: number }>(await llamar('/clientes/1', { headers: como(VENTAS) }));
    expect(c.saldo).toBe(5000);
    const lista = await json<{ items: { id: number; saldo: number }[] }>(
      await llamar('/clientes', { headers: como(VENTAS) }),
    );
    expect(lista.items.find((x) => x.id === 1)?.saldo).toBe(5000);
    expect(lista.items.find((x) => x.id === 2)?.saldo).toBe(0);
  });

  it('con cliente y pago parcial queda parcial', async () => {
    const r = await mostrador({
      clienteId: 1,
      items: [{ productoId: 1, cantidad: 2000 }],
      pagos: [{ metodo: 'efectivo', monto: 2000 }],
    });
    expect(await json<PedidoR>(r)).toMatchObject({ estadoPago: 'parcial', saldo: 3000 });
  });

  it('ignora lo encargado por otros pedidos (usa el físico), no se bloquea por stock y exige cantidad entera', async () => {
    const id = await pedido(5);
    expect((await estado(id, 'confirmado')).status).toBe(200); // encarga 5; hay 5 en mano
    const ok = await mostrador({
      items: [{ productoId: 1, cantidad: 3000 }],
      pagos: [{ metodo: 'efectivo', monto: 7500 }],
    });
    expect(ok.status).toBe(201); // el encargo no reserva: quedan 2 en mano
    // Quedan 2 en mano: pide 3 y 1 queda sin lote (no se bloquea por stock).
    const r = await mostrador({
      clienteId: 1,
      items: [{ productoId: 1, cantidad: 3000 }],
    });
    expect(r.status).toBe(201);
    expect((await json<{ porRegularizar: unknown[] }>(r)).porRegularizar).toEqual([
      { productoId: 1, nombre: 'Queso fresco', unidad: 'unidad', cantidad: 1000 },
    ]);
    expect(await num('SELECT SUM(cantidad_sin_lote) AS n FROM pedido_items')).toBe(1000);
    expect(await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Q-1'")).toBe(0);
    expect(
      (await mostrador({ clienteId: 1, items: [{ productoId: 1, cantidad: 1500 }] })).status,
    ).toBe(400);
  });

  it('sin ningún stock la venta de mostrador igual se crea: todo queda por regularizar', async () => {
    const r = await mostrador({
      items: [{ productoId: 2, cantidad: 2000 }],
      pagos: [{ metodo: 'efectivo', monto: 6000 }],
    });
    expect(r.status).toBe(201);
    expect(await json<{ porRegularizar: unknown[] }>(r)).toMatchObject({
      porRegularizar: [{ productoId: 2, cantidad: 2000 }],
    });
    expect(await num('SELECT cantidad_sin_lote AS n FROM pedido_items')).toBe(2000);
    expect(await num('SELECT COUNT(*) AS n FROM pedido_item_lotes')).toBe(0);
    const hoyIso = hoy;
    const res = await json<{ ventasSinCosto: number }>(
      await llamar(`/reportes/resumen?desde=${hoyIso}&hasta=${hoyIso}`, { headers: como(ADMIN) }),
    );
    expect(res.ventasSinCosto).toBe(6000);
    const v = await llamar(`/reportes/resumen?desde=${hoyIso}&hasta=${hoyIso}`, {
      headers: como(VENTAS),
    });
    expect(await json<Record<string, unknown>>(v)).not.toHaveProperty('ventasSinCosto');
  });

  it('bodega no puede vender en mostrador', async () => {
    const r = await mostrador({ clienteId: 1, items: [{ productoId: 1, cantidad: 1000 }] }, BODEGA);
    expect(r.status).toBe(403);
  });

  it('es atómico: si falla el descuento de lote no queda pedido ni pago', async () => {
    const [l] = (await env.DB.prepare("SELECT id FROM lotes WHERE codigo_lote = 'Q-1'").all())
      .results as {
      id: number;
    }[];
    await expect(
      crearMostrador(createDb(env.DB), {
        clienteId: null,
        subtotal: 2500,
        descuento: 0,
        total: 2500,
        notas: null,
        token: 'tok-atomico',
        usuarioId: 1,
        items: [
          {
            productoId: 1,
            nombreProducto: 'Queso fresco',
            unidad: 'unidad',
            cantidad: 1000,
            precioUnitario: 2500,
            descuento: 0,
            subtotal: 2500,
          },
        ],
        // Asignación imposible: más de lo que tiene el lote (viola el CHECK del lote).
        salidas: [
          {
            itemIndex: 0,
            productoId: 1,
            sinLote: 0,
            asignaciones: [{ loteId: l?.id ?? 0, cantidad: 99000, costoUnitario: 1000 }],
          },
        ],
        pagos: [{ metodo: 'efectivo', monto: 2500, referencia: null }],
      }),
    ).rejects.toThrow();
    for (const t of ['pedidos', 'pedido_items', 'pedido_eventos', 'pagos', 'pedido_item_lotes'])
      expect(await num(`SELECT COUNT(*) AS n FROM ${t}`)).toBe(0);
    expect(
      await num("SELECT COUNT(*) AS n FROM movimientos_inventario WHERE tipo = 'salida_venta'"),
    ).toBe(0);
    expect(await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Q-1'")).toBe(
      5000,
    );
  });
});

describe('margen, cobranzas y tablero', () => {
  it('el margen solo aparece para admin y es correcto', async () => {
    await lote(1, 'Q-0', sumarDias(hoy, 3), 2000, 900);
    const r = await llamar('/pedidos/mostrador', {
      method: 'POST',
      headers: como(VENTAS),
      json: {
        items: [{ productoId: 1, cantidad: 3000, descuento: 500 }],
        descuento: 200,
        pagos: [{ metodo: 'efectivo', monto: 6800 }],
      },
    });
    expect(r.status).toBe(201);
    const { id } = await json<PedidoR>(r);
    // costo = round(2000×900/1000) + round(1000×1000/1000) = 1800 + 1000
    const admin = await ver(id, ADMIN);
    expect(admin.costo).toBe(2800);
    expect(admin.margen).toBe(7500 - 500 - 200 - 2800);
    const ventas = await ver(id, VENTAS);
    expect(ventas).not.toHaveProperty('costo');
    expect(ventas).not.toHaveProperty('margen');
    // Sin lotes asignados (pedido pendiente) tampoco hay margen, ni siquiera para admin.
    expect(await ver(await pedido())).not.toHaveProperty('margen');
  });

  it('cobranzas agrupa por cliente y excluye cancelados y pagados', async () => {
    const a = await pedido(2); // cliente 1, 5000
    const b = await pedido(4); // cliente 1, 10000
    await pagar(b, 1000);
    const c = await pedido(1, { clienteId: 2 }); // cliente 2, 2500
    const pagado = await pedido(1);
    await pagar(pagado, 2500);
    const cancelado = await pedido(1);
    await estado(cancelado, 'cancelado');
    // Pedido sin cliente (mostrador) pagado completo: nunca aparece.
    await llamar('/pedidos/mostrador', {
      method: 'POST',
      headers: como(ADMIN),
      json: {
        items: [{ productoId: 1, cantidad: 1000 }],
        pagos: [{ metodo: 'efectivo', monto: 2500 }],
      },
    });

    const r = await llamar('/cobranzas', { headers: como(BODEGA) });
    expect(r.status).toBe(200);
    const g =
      await json<
        {
          clienteId: number;
          nombre: string;
          telefono: string;
          pedidosCount: number;
          saldoTotal: number;
          masAntiguoAt: string;
          pedidos: { id: number; estado: string; total: number; pagado: number; saldo: number }[];
        }[]
      >(r);
    expect(g.map((x) => x.clienteId)).toEqual([1, 2]); // por saldo descendente
    expect(g[0]).toMatchObject({
      nombre: 'Rosa Quispe',
      telefono: '999111222',
      pedidosCount: 2,
      saldoTotal: 5000 + 9000,
    });
    expect(g[0]?.pedidos.map((p) => p.id)).toEqual([a, b]);
    expect(g[0]?.pedidos[1]).toMatchObject({
      total: 10000,
      pagado: 1000,
      saldo: 9000,
      estado: 'pendiente',
    });
    expect(g[0]?.masAntiguoAt).toBe(
      (
        await env.DB.prepare(`SELECT created_at AS c FROM pedidos WHERE id = ${a}`).first<{
          c: string;
        }>()
      )?.c,
    );
    expect(g[1]).toMatchObject({ pedidosCount: 1, saldoTotal: 2500 });
    expect(g[1]?.pedidos[0]?.id).toBe(c);
    await invariante();
  });

  it('el tablero excluye mostrador e incluye estadoPago; la lista filtra por tipo y estadoPago', async () => {
    const id = await pedido(2);
    await pagar(id, 1000);
    const m = await json<PedidoR>(
      await llamar('/pedidos/mostrador', {
        method: 'POST',
        headers: como(ADMIN),
        json: { clienteId: 1, items: [{ productoId: 1, cantidad: 1000 }] },
      }),
    );
    const tab = await json<
      { id: number; estadoPago: string; totalPagado: number; saldo: number }[]
    >(await llamar('/pedidos/tablero', { headers: como(ADMIN) }));
    expect(tab.map((t) => t.id)).toEqual([id]);
    expect(tab[0]).toMatchObject({ estadoPago: 'parcial', totalPagado: 1000, saldo: 4000 });

    const lista = await json<{ items: { id: number; saldo: number; estadoPago: string }[] }>(
      await llamar('/pedidos?tipo=mostrador', { headers: como(ADMIN) }),
    );
    expect(lista.items.map((x) => x.id)).toEqual([m.id]);
    expect(lista.items[0]).toMatchObject({ estadoPago: 'pendiente', saldo: 2500 });
    const parciales = await json<{ items: { id: number }[] }>(
      await llamar('/pedidos?estadoPago=parcial,pagado', { headers: como(ADMIN) }),
    );
    expect(parciales.items.map((x) => x.id)).toEqual([id]);
  });
});
