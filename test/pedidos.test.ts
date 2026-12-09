import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hoyLima, sumarDias } from '../src/contract/index.ts';
import { llamar, lote, lotesDescuadrados, sembrar, sembrarLotes } from './helpers.ts';

const hoy = hoyLima();
const ADMIN = 'admin@leche.local';
const VENTAS = 'ventas@leche.local';
const BODEGA = 'almacen@leche.local';
const como = (email: string) => ({ 'X-Dev-User': email });

beforeEach(async () => {
  await sembrar();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO clientes (nombre, telefono) VALUES ('Rosa Quispe','999111222'),('Inactivo SA','900000000')",
    ),
    env.DB.prepare('UPDATE clientes SET activo = 0 WHERE id = 2'),
    env.DB.prepare(
      "INSERT INTO cliente_direcciones (cliente_id, direccion, distrito, principal) VALUES (1,'Av. Lima 123','Miraflores',1)",
    ),
  ]);
  await sembrarLotes(); // yogurt (3): 10 L vencido, 15 L por vencer, 5 L vigente
  await lote(1, 'Q-1', sumarDias(hoy, 7), 5000, 1000); // queso fresco: 5 u
});

type Pedido = {
  id: number;
  estado: string;
  total: number;
  subtotal: number;
  tokenSeguimiento: string;
  direccionEntrega: string | null;
  items: {
    id: number;
    cantidad: number;
    precioUnitario: number;
    subtotal: number;
    lotes: { codigoLote: string; cantidad: number; fechaVencimiento: string | null }[];
  }[];
  eventos: {
    estadoAnterior: string | null;
    estadoNuevo: string;
    usuarioNombre: string;
    nota: string | null;
  }[];
  siguientes: string[];
};
type Err = { error: { code: string; details: unknown } };

const crear = (json: Record<string, unknown>, email = ADMIN) =>
  llamar('/pedidos', { method: 'POST', json, headers: como(email) });
const estado = (id: number, est: string, email = ADMIN, nota?: string) =>
  llamar(`/pedidos/${id}/estado`, {
    method: 'POST',
    json: { estado: est, ...(nota ? { nota } : {}) },
    headers: como(email),
  });
const ver = async (id: number, email = ADMIN) =>
  (await (await llamar(`/pedidos/${id}`, { headers: como(email) })).json()) as Pedido;
const num = async (sql: string) => ((await env.DB.prepare(sql).first()) as { n: number }).n;

const despacho = (
  items: { productoId: number; cantidad: number; descuento?: number }[],
  extra = {},
) => ({
  tipoEntrega: 'despacho',
  clienteId: 1,
  direccionId: 1,
  items,
  ...extra,
});
const nuevo = async (json: Record<string, unknown>) => {
  const r = await crear(json);
  expect(r.status).toBe(201);
  return (await r.json()) as Pedido;
};

async function invariantes(pedidoId: number) {
  expect(await lotesDescuadrados()).toEqual([]);
  const r = await env.DB.prepare(
    `SELECT pi.id, pi.cantidad, COALESCE(SUM(pil.cantidad),0) AS asignado
     FROM pedido_items pi LEFT JOIN pedido_item_lotes pil ON pil.pedido_item_id = pi.id
     WHERE pi.pedido_id = ? GROUP BY pi.id HAVING pi.cantidad - pi.cantidad_sin_lote <> asignado`,
  )
    .bind(pedidoId)
    .all();
  expect(r.results).toEqual([]);
}

describe('crear pedido', () => {
  it('copia precio, nombre y unidad, calcula totales y crea el evento inicial', async () => {
    const p = await nuevo(
      despacho(
        [
          { productoId: 3, cantidad: 10500 },
          { productoId: 1, cantidad: 2000, descuento: 500 },
        ],
        { descuento: 100, costoEnvio: 300 },
      ),
    );
    // 800 * 10.5 = 8400; 2500*2 - 500 = 4500
    expect(p.items.map((i) => i.subtotal)).toEqual([8400, 4500]);
    expect(p.subtotal).toBe(12900);
    expect(p.total).toBe(12900 - 100 + 300);
    expect(p.direccionEntrega).toBe('Av. Lima 123, Miraflores');
    expect(p.tokenSeguimiento).toMatch(/^[0-9a-f]{24}$/);
    expect(p.estado).toBe('pendiente');
    expect(p.eventos).toMatchObject([{ estadoAnterior: null, estadoNuevo: 'pendiente' }]);
    expect(p.siguientes).toEqual(['confirmado', 'cancelado']);
    const pago = await env.DB.prepare('SELECT estado_pago, total_pagado FROM pedidos').first();
    expect(pago).toEqual({ estado_pago: 'pendiente', total_pagado: 0 });
  });

  it('el precio no cambia si luego cambia el del producto', async () => {
    const p = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    await env.DB.prepare('UPDATE productos SET precio_venta = 9999 WHERE id = 1').run();
    const v = await ver(p.id);
    expect(v.items[0]?.precioUnitario).toBe(2500);
    expect(v.total).toBe(2500);
  });

  it('despacho con texto y guardarDireccion agrega la dirección; retiro sin dirección', async () => {
    const p = await nuevo(
      despacho([{ productoId: 1, cantidad: 1000 }], {
        direccionId: undefined,
        direccionTexto: 'Jr. Nuevo 9',
        guardarDireccion: true,
      }),
    );
    expect(p.direccionEntrega).toBe('Jr. Nuevo 9');
    expect(await num('SELECT COUNT(*) AS n FROM cliente_direcciones WHERE cliente_id = 1')).toBe(2);
    const r = await nuevo({
      tipoEntrega: 'retiro',
      clienteId: 1,
      items: [{ productoId: 1, cantidad: 1000 }],
    });
    expect(r.direccionEntrega).toBeNull();
  });

  it('valida: despacho sin dirección, retiro con envío, producto/cliente inactivo, cantidad', async () => {
    const it1 = [{ productoId: 1, cantidad: 1000 }];
    expect((await crear({ tipoEntrega: 'despacho', clienteId: 1, items: it1 })).status).toBe(400);
    expect(
      (await crear({ tipoEntrega: 'retiro', clienteId: 1, items: it1, costoEnvio: 100 })).status,
    ).toBe(400);
    expect((await crear(despacho([{ productoId: 1, cantidad: 1500 }]))).status).toBe(400);
    expect((await crear(despacho(it1, { clienteId: 2 }))).status).toBe(422);
    await env.DB.prepare('UPDATE productos SET activo = 0 WHERE id = 2').run();
    const r = await crear(despacho([{ productoId: 2, cantidad: 1000 }]));
    expect(r.status).toBe(422);
    expect(((await r.json()) as Err).error.code).toBe('PRODUCTO_INACTIVO');
    expect((await crear(despacho(it1), BODEGA)).status).toBe(403);
  });
});

describe('ciclo de despacho con FEFO', () => {
  it('pendiente → confirmado → preparado → enviado → entregado, repartiendo entre lotes', async () => {
    const p = await nuevo(
      despacho([
        { productoId: 3, cantidad: 18000 }, // 15 L por vencer + 3 L vigente
        { productoId: 1, cantidad: 2000 },
      ]),
    );
    expect((await estado(p.id, 'confirmado', VENTAS)).status).toBe(200);
    expect((await estado(p.id, 'preparado', BODEGA)).status).toBe(200);
    expect((await estado(p.id, 'enviado', BODEGA)).status).toBe(200);
    const r = await estado(p.id, 'entregado', ADMIN);
    expect(r.status).toBe(200);
    const v = (await r.json()) as Pedido;
    expect(v.estado).toBe('entregado');
    expect(v.siguientes).toEqual([]);
    expect(v.items[0]?.lotes.map((l) => [l.codigoLote, l.cantidad])).toEqual([
      ['Y-POR-VENCER', 15000],
      ['Y-VIGENTE', 3000],
    ]);
    expect(v.items[0]?.lotes[0]?.fechaVencimiento).toBe(sumarDias(hoy, 2));
    expect(v.eventos.map((e) => e.estadoNuevo)).toEqual([
      'pendiente',
      'confirmado',
      'preparado',
      'enviado',
      'entregado',
    ]);
    const quedan = await env.DB.prepare(
      'SELECT codigo_lote AS c, cantidad_actual AS n FROM lotes WHERE producto_id IN (1,3) ORDER BY id',
    ).all();
    expect(quedan.results).toEqual([
      { c: 'Y-VENCIDO', n: 10000 },
      { c: 'Y-POR-VENCER', n: 0 },
      { c: 'Y-VIGENTE', n: 2000 },
      { c: 'Q-1', n: 3000 },
    ]);
    expect(
      await num(
        "SELECT COUNT(*) AS n FROM movimientos_inventario WHERE tipo = 'salida_venta' AND cantidad < 0 AND referencia_tipo = 'pedido'",
      ),
    ).toBe(3);
    await invariantes(p.id);
    const fin = await env.DB.prepare('SELECT finalizado_at AS f FROM pedidos').first<{
      f: string;
    }>();
    expect(fin?.f).toBeTruthy();
  });

  it('sale primero el lote que vence antes cuando alcanza', async () => {
    const p = await nuevo(despacho([{ productoId: 3, cantidad: 4000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado', 'entregado']) await estado(p.id, e);
    const v = await ver(p.id);
    expect(v.items[0]?.lotes.map((l) => l.codigoLote)).toEqual(['Y-POR-VENCER']);
    await invariantes(p.id);
  });

  it('retiro: hasta retirado', async () => {
    const p = await nuevo({
      tipoEntrega: 'retiro',
      clienteId: 1,
      items: [{ productoId: 1, cantidad: 3000 }],
    });
    for (const e of ['confirmado', 'preparado', 'listo_retiro']) {
      expect((await estado(p.id, e, e === 'confirmado' ? VENTAS : BODEGA)).status).toBe(200);
    }
    expect((await estado(p.id, 'entregado')).status).toBe(422);
    const r = await estado(p.id, 'retirado', VENTAS);
    expect(((await r.json()) as Pedido).estado).toBe('retirado');
    await invariantes(p.id);
  });

  it('nunca usa lotes vencidos: entrega lo no vencido y deja el resto por regularizar', async () => {
    const p = await nuevo(despacho([{ productoId: 3, cantidad: 18000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado']) await estado(p.id, e);
    // El lote vigente vence ayer: quedan 15 L no vencidos.
    await env.DB.prepare("UPDATE lotes SET fecha_vencimiento = ? WHERE codigo_lote = 'Y-VIGENTE'")
      .bind(sumarDias(hoy, -1))
      .run();
    const r = await estado(p.id, 'entregado');
    expect(r.status).toBe(200);
    const v = (await r.json()) as Pedido & { porRegularizar: unknown };
    expect(v.estado).toBe('entregado');
    expect(v.porRegularizar).toEqual([
      { productoId: 3, nombre: 'Yogurt fresa', unidad: 'litro', cantidad: 3000 },
    ]);
    expect(await num('SELECT cantidad_sin_lote AS n FROM pedido_items')).toBe(3000);
    expect(
      await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Y-VENCIDO'"),
    ).toBe(10000);
    expect(
      await num("SELECT cantidad_actual AS n FROM lotes WHERE codigo_lote = 'Y-VIGENTE'"),
    ).toBe(5000);
    await invariantes(p.id);
  });

  it('con stock parcial asigna lo que hay y el resto queda sin lote; con stock completo no', async () => {
    const p = await nuevo(despacho([{ productoId: 1, cantidad: 7000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado']) await estado(p.id, e);
    const r = await estado(p.id, 'entregado'); // hay 5 u
    const v = (await r.json()) as Pedido & { porRegularizar: { cantidad: number }[] };
    expect(v.porRegularizar.map((x) => x.cantidad)).toEqual([2000]);
    expect(v.items[0]?.lotes.map((l) => l.cantidad)).toEqual([5000]);
    expect(await num('SELECT cantidad_sin_lote AS n FROM pedido_items')).toBe(2000);
    await invariantes(p.id);

    const q = await nuevo(despacho([{ productoId: 3, cantidad: 1000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado']) await estado(q.id, e);
    const rq = (await (await estado(q.id, 'entregado')).json()) as { porRegularizar: unknown[] };
    expect(rq.porRegularizar).toEqual([]);
  });

  it('un lote que no alcanza al ejecutar (CHECK) da 409 y no deja datos parciales', async () => {
    const p = await nuevo(despacho([{ productoId: 1, cantidad: 2000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado']) await estado(p.id, e);
    // Simula una carrera: el stock se consume después de planificar. Se fuerza con un trigger.
    await env.DB.exec(
      "CREATE TRIGGER fuerza_falla BEFORE UPDATE ON lotes BEGIN SELECT RAISE(ABORT, 'lotes_cantidad_actual_check'); END",
    );
    const r = await estado(p.id, 'entregado');
    await env.DB.exec('DROP TRIGGER fuerza_falla');
    expect(r.status).toBe(409);
    expect((await ver(p.id)).estado).toBe('enviado');
    expect(await num('SELECT COUNT(*) AS n FROM pedido_item_lotes')).toBe(0);
  });
});

describe('stock comprometido y confirmación', () => {
  it('crear y confirmar sin stock es válido (venta por encargo), aunque exceda lo disponible', async () => {
    const a = await nuevo(despacho([{ productoId: 3, cantidad: 18000 }]));
    expect((await estado(a.id, 'confirmado')).status).toBe(200);
    const b = await nuevo(despacho([{ productoId: 3, cantidad: 5000 }]));
    expect((await estado(b.id, 'confirmado')).status).toBe(200);
    // Producto sin ningún lote (queso andino).
    const c = await nuevo(despacho([{ productoId: 2, cantidad: 4000 }]));
    expect((await estado(c.id, 'confirmado')).status).toBe(200);
    expect((await ver(c.id)).estado).toBe('confirmado');
  });

  it('entregar y retirar sin stock funcionan; la compra posterior regulariza, lo más antiguo primero', async () => {
    const p = await nuevo(despacho([{ productoId: 2, cantidad: 4000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado']) await estado(p.id, e);
    const r = await estado(p.id, 'entregado');
    expect(r.status).toBe(200);
    expect(((await r.json()) as { porRegularizar: unknown }).porRegularizar).toEqual([
      { productoId: 2, nombre: 'Queso andino', unidad: 'unidad', cantidad: 4000 },
    ]);

    const r2 = await nuevo({
      tipoEntrega: 'retiro',
      clienteId: 1,
      items: [{ productoId: 2, cantidad: 3000 }],
    });
    for (const e of ['confirmado', 'preparado', 'listo_retiro']) await estado(r2.id, e);
    expect((await estado(r2.id, 'retirado')).status).toBe(200);
    expect(await num('SELECT SUM(cantidad_sin_lote) AS n FROM pedido_items')).toBe(7000);

    const stock = async () =>
      (
        (await (await llamar('/inventario/stock', { headers: como(ADMIN) })).json()) as {
          productoId: number;
          fisico: number;
          porRegularizar: number;
          disponible: number;
        }[]
      ).find((x) => x.productoId === 2);
    expect(await stock()).toMatchObject({ fisico: 0, porRegularizar: 7000, disponible: -7000 });
    const pp = (await (await llamar('/inventario/por-pedir', { headers: como(ADMIN) })).json()) as {
      productoId: number;
      encargado: number;
      porRegularizar: number;
      faltante: number;
    }[];
    expect(pp.find((x) => x.productoId === 2)).toMatchObject({
      encargado: 0,
      porRegularizar: 7000,
      faltante: 7000,
    });

    await env.DB.prepare("INSERT INTO proveedores (nombre) VALUES ('Establo')").run();
    const compra = await llamar('/compras', {
      method: 'POST',
      headers: como(ADMIN),
      json: {
        proveedorId: 1,
        fecha: hoy,
        items: [
          {
            productoId: 2,
            cantidad: 5000,
            costoUnitario: 1500,
            fechaVencimiento: sumarDias(hoy, 10),
          },
        ],
      },
    });
    expect(compra.status).toBe(201);
    // El pedido más antiguo (despacho) se cubre completo; el retiro recibe lo que queda.
    const filas = (
      await env.DB.prepare(
        'SELECT pedido_id AS p, cantidad_sin_lote AS s FROM pedido_items ORDER BY id',
      ).all()
    ).results;
    expect(filas).toEqual([
      { p: p.id, s: 0 },
      { p: r2.id, s: 2000 },
    ]);
    expect(await lotesDescuadrados()).toEqual([]);
    expect(await num('SELECT cantidad_actual AS n FROM lotes WHERE producto_id = 2')).toBe(0);
    const pil = (
      await env.DB.prepare(
        'SELECT pedido_item_id AS i, cantidad AS c, costo_unitario AS k FROM pedido_item_lotes ORDER BY id',
      ).all()
    ).results;
    expect(pil).toEqual([
      { i: 1, c: 4000, k: 1500 },
      { i: 2, c: 1000, k: 1500 },
    ]);
    const movs = (
      await env.DB.prepare(
        "SELECT cantidad AS c, referencia_id AS r, motivo AS m FROM movimientos_inventario WHERE tipo = 'salida_venta' ORDER BY id",
      ).all()
    ).results;
    expect(movs).toEqual([
      { c: -4000, r: p.id, m: 'Regularización de venta sin stock' },
      { c: -1000, r: r2.id, m: 'Regularización de venta sin stock' },
    ]);
    expect(await stock()).toMatchObject({ fisico: 0, porRegularizar: 2000, disponible: -2000 });
    // El lote ya cubrió ventas: la compra no se puede anular.
    const an = await llamar('/compras/1/anular', {
      method: 'POST',
      headers: como(ADMIN),
      json: { motivo: 'error de digitación' },
    });
    expect(an.status).toBe(409);
  });

  it('cancelar libera el comprometido y registra la nota', async () => {
    const a = await nuevo(despacho([{ productoId: 3, cantidad: 18000 }]));
    await estado(a.id, 'confirmado');
    const stock = async () => {
      const s = (await (await llamar('/inventario/stock', { headers: como(ADMIN) })).json()) as {
        productoId: number;
        comprometido: number;
        disponible: number;
      }[];
      return s.find((x) => x.productoId === 3);
    };
    expect(await stock()).toMatchObject({ comprometido: 18000, disponible: 2000 });
    const r = await estado(a.id, 'cancelado', VENTAS, 'El cliente desistió');
    expect(r.status).toBe(200);
    const v = (await r.json()) as Pedido;
    expect(v.eventos.at(-1)?.nota).toBe('El cliente desistió');
    expect(await stock()).toMatchObject({ comprometido: 0, disponible: 20000 });
  });
});

describe('permisos y reglas de transición', () => {
  it('bodega pasa a preparado pero no confirma ni cancela (403)', async () => {
    const p = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    expect((await estado(p.id, 'confirmado', BODEGA)).status).toBe(403);
    await estado(p.id, 'confirmado');
    expect((await estado(p.id, 'cancelado', BODEGA)).status).toBe(403);
    expect((await estado(p.id, 'preparado', BODEGA)).status).toBe(200);
  });

  it('transición inválida da 422 y enviado → preparado exige nota', async () => {
    const p = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    const inv = await estado(p.id, 'entregado');
    expect(inv.status).toBe(422);
    expect(((await inv.json()) as Err).error.code).toBe('TRANSICION_INVALIDA');
    for (const e of ['confirmado', 'preparado', 'enviado']) await estado(p.id, e);
    expect((await estado(p.id, 'preparado', BODEGA)).status).toBe(400);
    expect((await estado(p.id, 'preparado', BODEGA, 'Nadie en casa')).status).toBe(200);
  });
});

describe('editar pedido', () => {
  it('reemplaza items y recalcula con el precio vigente; fuera de pendiente da 409', async () => {
    const p = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    await env.DB.prepare('UPDATE productos SET precio_venta = 3000 WHERE id = 1').run();
    const r = await llamar(`/pedidos/${p.id}`, {
      method: 'PATCH',
      headers: como(VENTAS),
      json: despacho([
        { productoId: 1, cantidad: 2000 },
        { productoId: 2, cantidad: 1000 },
      ]),
    });
    expect(r.status).toBe(200);
    const v = (await r.json()) as Pedido;
    expect(v.items.map((i) => i.subtotal)).toEqual([6000, 3000]);
    expect(v.total).toBe(9000);
    expect(await num(`SELECT COUNT(*) AS n FROM pedido_items WHERE pedido_id = ${p.id}`)).toBe(2);
    await lote(2, 'QA-1', null, 5000, 1500);
    expect((await estado(p.id, 'confirmado')).status).toBe(200);
    const r2 = await llamar(`/pedidos/${p.id}`, {
      method: 'PATCH',
      headers: como(ADMIN),
      json: despacho([{ productoId: 1, cantidad: 1000 }]),
    });
    expect(r2.status).toBe(409);
    expect(await num(`SELECT COUNT(*) AS n FROM pedido_items WHERE pedido_id = ${p.id}`)).toBe(2);
    const r3 = await llamar(`/pedidos/${p.id}`, {
      method: 'PATCH',
      headers: como(BODEGA),
      json: despacho([{ productoId: 1, cantidad: 1000 }]),
    });
    expect(r3.status).toBe(403);
  });
});

describe('listado y tablero', () => {
  it('lista con resumen, busca por número o cliente y filtra por estado', async () => {
    const p = await nuevo(
      despacho([
        { productoId: 3, cantidad: 10000 },
        { productoId: 1, cantidad: 2000 },
      ]),
    );
    await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    await estado(p.id, 'confirmado');
    const r = await llamar('/pedidos?estado=confirmado,preparado', { headers: como(ADMIN) });
    const body = (await r.json()) as {
      items: { id: number; clienteNombre: string; itemsCount: number; resumen: string }[];
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: p.id,
      clienteNombre: 'Rosa Quispe',
      itemsCount: 2,
      resumen: '10 L Yogurt fresa · 2 u Queso fresco',
    });
    const q = await llamar(`/pedidos?q=${p.id}`, { headers: como(ADMIN) });
    expect(((await q.json()) as { items: unknown[] }).items).toHaveLength(1);
    const q2 = await llamar('/pedidos?q=rosa&limit=1', { headers: como(ADMIN) });
    const b2 = (await q2.json()) as { items: { id: number }[]; nextCursor: number | null };
    expect(b2.items).toHaveLength(1);
    expect(b2.nextCursor).toBe(b2.items[0]?.id);
  });

  it('el tablero trae los abiertos y los finalizados o cancelados hoy, con siguientes por rol', async () => {
    const abierto = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    const cancelado = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    await estado(cancelado.id, 'cancelado');
    const entregado = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    for (const e of ['confirmado', 'preparado', 'enviado', 'entregado'])
      await estado(entregado.id, e);
    const viejo = await nuevo(despacho([{ productoId: 1, cantidad: 1000 }]));
    await estado(viejo.id, 'cancelado');
    await env.DB.prepare('UPDATE pedidos SET finalizado_at = ? WHERE id = ?')
      .bind(`${sumarDias(hoy, -2)}T15:00:00.000Z`, viejo.id)
      .run();

    type Tarjeta = { id: number; estado: string; siguientes: string[]; resumen: string };
    const t = async (email: string) =>
      (await (await llamar('/pedidos/tablero', { headers: como(email) })).json()) as Tarjeta[];
    const admin = await t(ADMIN);
    expect(admin.map((x) => x.id).sort()).toEqual([abierto.id, cancelado.id, entregado.id]);
    expect(admin.find((x) => x.id === abierto.id)?.siguientes).toEqual(['confirmado', 'cancelado']);
    expect(admin.find((x) => x.id === entregado.id)?.siguientes).toEqual([]);
    expect(admin[0]?.resumen).toBe('1 u Queso fresco');
    const bodega = await t(BODEGA);
    expect(bodega.find((x) => x.id === abierto.id)?.siguientes).toEqual([]);
  });
});
