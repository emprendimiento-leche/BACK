import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hoyLima, sumarDias } from '../src/contract/index.ts';
import { lote as crearLote, llamar, lotesDescuadrados, sembrar, sembrarLotes } from './helpers.ts';

beforeEach(async () => {
  await sembrar();
  await sembrarLotes();
});

const hoy = hoyLima();
const post = (path: string, json: unknown, email = 'admin@leche.local') =>
  llamar(path, { method: 'POST', json, headers: { 'X-Dev-User': email } });
const lote = async (id: number) =>
  (await env.DB.prepare('SELECT * FROM lotes WHERE id = ?').bind(id).first()) as {
    cantidad_actual: number;
    cantidad_inicial: number;
  };

// Lotes de yogurt: 1 vencido 10 L, 2 por vencer 15 L, 3 vigente 5 L.

describe('stock', () => {
  type Fila = Record<string, number | string | boolean | null>;
  const stock = async (q = '') => (await (await llamar(`/inventario/stock${q}`)).json()) as Fila[];

  it('el lote vencido no cuenta como físico y bajoMinimo se calcula con el físico', async () => {
    const y = (await stock()).find((s) => s.productoId === 3);
    expect(y).toMatchObject({
      fisico: 20000,
      vencido: 10000,
      comprometido: 0,
      disponible: 20000,
      stockMinimo: 25000,
      bajoMinimo: true,
      valorizado: 4500, // 15 L × 200 + 5 L × 300
      proximoVencimiento: sumarDias(hoy, 2),
    });
    const q = (await stock()).find((s) => s.productoId === 1);
    expect(q).toMatchObject({ fisico: 0, bajoMinimo: false, proximoVencimiento: null });
  });

  it('al reponer sobre el mínimo deja de estar bajo; inactivos solo con incluirInactivos', async () => {
    await env.DB.prepare('UPDATE productos SET stock_minimo = 20000 WHERE id = 3').run();
    expect((await stock()).find((s) => s.productoId === 3)?.bajoMinimo).toBe(false);
    await env.DB.prepare('UPDATE productos SET activo = 0 WHERE id = 1').run();
    expect((await stock()).some((s) => s.productoId === 1)).toBe(false);
    expect((await stock('?incluirInactivos=true')).some((s) => s.productoId === 1)).toBe(true);
  });
});

describe('lotes', () => {
  type L = {
    codigoLote: string;
    estado: string;
    diasParaVencer: number | null;
    productoNombre: string;
    unidad: string;
  };
  const lista = async (q = '') => (await (await llamar(`/inventario/lotes${q}`)).json()) as L[];

  it('estado y días según hoyLima', async () => {
    const todos = await lista();
    expect(todos.map((l) => [l.codigoLote, l.estado, l.diasParaVencer])).toEqual([
      ['Y-VENCIDO', 'vencido', -1],
      ['Y-POR-VENCER', 'por_vencer', 2],
      ['Y-VIGENTE', 'vigente', 30],
    ]);
    expect(todos[0]).toMatchObject({ productoNombre: 'Yogurt fresa', unidad: 'litro' });
  });

  it('filtra por estado y por dias', async () => {
    expect((await lista('?estado=por_vencer')).map((l) => l.codigoLote)).toEqual(['Y-POR-VENCER']);
    expect((await lista('?estado=vencido')).map((l) => l.codigoLote)).toEqual(['Y-VENCIDO']);
    expect((await lista('?estado=vigente')).map((l) => l.codigoLote)).toEqual(['Y-VIGENTE']);
    expect((await lista('?estado=por_vencer&dias=1')).map((l) => l.codigoLote)).toEqual([]);
    expect((await lista('?estado=por_vencer&dias=40')).map((l) => l.codigoLote)).toEqual([
      'Y-POR-VENCER',
      'Y-VIGENTE',
    ]);
  });

  it('conStock por defecto oculta lotes vacíos', async () => {
    await post('/inventario/mermas', { loteId: 3, cantidad: 5000, motivo: 'Se cayó todo' });
    expect(await lista()).toHaveLength(2);
    expect(await lista('?conStock=false')).toHaveLength(3);
    expect((await lista('?productoId=1')).length).toBe(0);
  });
});

describe('mermas', () => {
  it('descuenta del lote (aun vencido) y registra el movimiento', async () => {
    const r = await post('/inventario/mermas', { loteId: 1, cantidad: 2500, motivo: 'Se agrió' });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ id: 1, cantidadActual: 7500 });
    const m = await env.DB.prepare(
      "SELECT * FROM movimientos_inventario WHERE tipo = 'merma'",
    ).first();
    expect(m).toMatchObject({
      lote_id: 1,
      producto_id: 3,
      cantidad: -2500,
      motivo: 'Se agrió',
      referencia_tipo: 'manual',
    });
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('mayor a lo disponible: 409 con disponible y el lote queda intacto', async () => {
    const antes = await env.DB.prepare('SELECT COUNT(*) n FROM movimientos_inventario').first();
    const r = await post('/inventario/mermas', { loteId: 3, cantidad: 5001, motivo: 'Demasiado' });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({
      error: { code: 'STOCK_INSUFICIENTE', details: { disponible: 5000 } },
    });
    expect((await lote(3)).cantidad_actual).toBe(5000);
    expect(await env.DB.prepare('SELECT COUNT(*) n FROM movimientos_inventario').first()).toEqual(
      antes,
    );
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('valida: lote inexistente 404, cantidad 0 400, roles', async () => {
    expect(
      (await post('/inventario/mermas', { loteId: 99, cantidad: 1, motivo: 'abc' })).status,
    ).toBe(404);
    expect(
      (await post('/inventario/mermas', { loteId: 1, cantidad: 0, motivo: 'abc' })).status,
    ).toBe(400);
    expect((await post('/inventario/mermas', { loteId: 1, cantidad: 1, motivo: '' })).status).toBe(
      400,
    );
    expect(
      (
        await post(
          '/inventario/mermas',
          { loteId: 1, cantidad: 1, motivo: 'abc' },
          'ventas@leche.local',
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          '/inventario/mermas',
          { loteId: 1, cantidad: 1, motivo: 'abc' },
          'almacen@leche.local',
        )
      ).status,
    ).toBe(201);
  });

  it('en producto por unidad exige enteros', async () => {
    await env.DB.prepare(
      "INSERT INTO lotes (producto_id, codigo_lote, cantidad_inicial, cantidad_actual, costo_unitario) VALUES (1,'Q',5000,5000,10)",
    ).run();
    await env.DB.prepare(
      "INSERT INTO movimientos_inventario (producto_id, lote_id, tipo, cantidad, costo_unitario, referencia_tipo, usuario_id) VALUES (1,4,'ajuste',5000,10,'manual',1)",
    ).run();
    expect(
      (await post('/inventario/mermas', { loteId: 4, cantidad: 1500, motivo: 'abc' })).status,
    ).toBe(400);
    expect(
      (await post('/inventario/mermas', { loteId: 4, cantidad: 2000, motivo: 'abc' })).status,
    ).toBe(201);
  });
});

describe('ajustes', () => {
  it('negativo: requiere lote y funciona como merma con tipo ajuste', async () => {
    const sin = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: -1000,
      motivo: 'Conteo físico',
    });
    expect(sin.status).toBe(400);
    const r = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: -1000,
      motivo: 'Conteo físico',
      loteId: 2,
    });
    expect(r.status).toBe(201);
    expect((await lote(2)).cantidad_actual).toBe(14000);
    const m = await env.DB.prepare(
      'SELECT * FROM movimientos_inventario ORDER BY id DESC LIMIT 1',
    ).first();
    expect(m).toMatchObject({ tipo: 'ajuste', cantidad: -1000, lote_id: 2 });
    const mas = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: -99000,
      motivo: 'Conteo físico',
      loteId: 2,
    });
    expect(mas.status).toBe(409);
    expect(await mas.json()).toMatchObject({ error: { code: 'STOCK_INSUFICIENTE' } });
    const otro = await post('/inventario/ajustes', {
      productoId: 1,
      cantidad: -1000,
      motivo: 'Conteo físico',
      loteId: 2,
    });
    expect(otro.status).toBe(400);
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('positivo con lote: suma hasta la cantidad inicial; más allá 409', async () => {
    await post('/inventario/mermas', { loteId: 2, cantidad: 4000, motivo: 'Merma previa' });
    const ok = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: 3000,
      motivo: 'Conteo físico',
      loteId: 2,
    });
    expect(ok.status).toBe(201);
    expect((await lote(2)).cantidad_actual).toBe(14000);
    const mal = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: 1001,
      motivo: 'Conteo físico',
      loteId: 2,
    });
    expect(mal.status).toBe(409);
    const j = (await mal.json()) as { error: { code: string; message: string } };
    expect(j.error.code).toBe('AJUSTE_EXCEDE_LOTE');
    expect(j.error.message).toContain('ajuste sin lote');
    expect((await lote(2)).cantidad_actual).toBe(14000);
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('positivo sin lote: crea AJ{fecha}-{SKU}; exige costo y vencimiento si es perecible', async () => {
    const base = { productoId: 3, cantidad: 7000, motivo: 'Hallazgo en cámara' };
    expect((await post('/inventario/ajustes', base)).status).toBe(400); // sin costo
    expect((await post('/inventario/ajustes', { ...base, costoUnitario: 250 })).status).toBe(400); // sin vencimiento
    const r = await post('/inventario/ajustes', {
      ...base,
      costoUnitario: 250,
      fechaVencimiento: sumarDias(hoy, 5),
    });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({
      codigoLote: `AJ${hoy.replaceAll('-', '')}-YOG-1`,
      cantidadInicial: 7000,
      cantidadActual: 7000,
      costoUnitario: 250,
      compraItemId: null,
    });
    const m = await env.DB.prepare(
      'SELECT * FROM movimientos_inventario ORDER BY id DESC LIMIT 1',
    ).first();
    expect(m).toMatchObject({ tipo: 'ajuste', cantidad: 7000, lote_id: 4, costo_unitario: 250 });
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('positivos sobre producto inactivo: 422 PRODUCTO_INACTIVO; negativos siguen permitidos', async () => {
    await env.DB.prepare('UPDATE productos SET activo = 0 WHERE id = 3').run();
    const r = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: 1000,
      motivo: 'Conteo físico',
      costoUnitario: 1,
      fechaVencimiento: sumarDias(hoy, 5),
    });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: { code: 'PRODUCTO_INACTIVO' } });
    const n = await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: -1000,
      motivo: 'Conteo físico',
      loteId: 1,
    });
    expect(n.status).toBe(201);
  });

  it('valida: cantidad 0 y motivo corto; ventas 403', async () => {
    expect(
      (
        await post('/inventario/ajustes', {
          productoId: 3,
          cantidad: 0,
          motivo: 'Conteo físico',
          costoUnitario: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post('/inventario/ajustes', {
          productoId: 3,
          cantidad: 10,
          motivo: 'abc',
          costoUnitario: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(
          '/inventario/ajustes',
          { productoId: 3, cantidad: 10, motivo: 'Conteo físico', costoUnitario: 1 },
          'ventas@leche.local',
        )
      ).status,
    ).toBe(403);
  });
});

describe('kardex', () => {
  type K = {
    id: number;
    tipo: string;
    cantidad: number;
    saldo: number;
    codigoLote: string;
    usuarioNombre: string;
    motivo: string | null;
  };
  type Pag = { items: K[]; nextCursor: number | null; unidad: string };

  it('del más reciente al más antiguo, con saldo acumulado del producto', async () => {
    await post('/inventario/mermas', { loteId: 1, cantidad: 4000, motivo: 'Se agrió' });
    await post('/inventario/ajustes', {
      productoId: 3,
      cantidad: -1000,
      motivo: 'Conteo físico',
      loteId: 2,
    });
    const k = (await (await llamar('/productos/3/kardex')).json()) as Pag;
    expect(k.unidad).toBe('litro');
    expect(k.items.map((i) => [i.tipo, i.cantidad, i.saldo])).toEqual([
      ['ajuste', -1000, 25000],
      ['merma', -4000, 26000],
      ['ajuste', 5000, 30000],
      ['ajuste', 15000, 25000],
      ['ajuste', 10000, 10000],
    ]);
    expect(k.items[0]).toMatchObject({
      codigoLote: 'Y-POR-VENCER',
      usuarioNombre: 'Admin',
      motivo: 'Conteo físico',
    });
    expect(k.items[0]?.saldo).toBe(25000);
  });

  it('pagina por cursor conservando el saldo', async () => {
    await post('/inventario/mermas', { loteId: 1, cantidad: 4000, motivo: 'Se agrió' });
    const p1 = (await (await llamar('/productos/3/kardex?limit=2')).json()) as Pag;
    expect(p1.items.map((i) => i.saldo)).toEqual([26000, 30000]);
    const p2 = (await (
      await llamar(`/productos/3/kardex?limit=2&cursor=${p1.nextCursor}`)
    ).json()) as Pag;
    expect(p2.items.map((i) => i.saldo)).toEqual([25000, 10000]);
    expect(p2.nextCursor).toBeNull();
    expect((await llamar('/productos/99/kardex')).status).toBe(404);
  });
});

describe('productos: stock mínimo coherente con la unidad', () => {
  it('en unidad solo múltiplos de 1000 (crear y PATCH)', async () => {
    const nuevo = { sku: 'X-1', nombre: 'X', unidad: 'unidad', precioVenta: 100 };
    expect((await post('/productos', { ...nuevo, stockMinimo: 1500 })).status).toBe(400);
    expect((await post('/productos', { ...nuevo, stockMinimo: 2000 })).status).toBe(201);
    const l = await post('/productos', {
      ...nuevo,
      sku: 'X-2',
      unidad: 'litro',
      stockMinimo: 1500,
    });
    expect(l.status).toBe(201);
    const patch = (id: number, json: unknown) =>
      llamar(`/productos/${id}`, { method: 'PATCH', json });
    expect((await patch(1, { stockMinimo: 1500 })).status).toBe(400); // QSO-1 es unidad
    expect((await patch(3, { stockMinimo: 1500 })).status).toBe(200); // YOG-1 es litro
  });
});

describe('GET /inventario/por-pedir', () => {
  type Fila = {
    productoId: number;
    encargado: number;
    disponible: number;
    faltante: number;
    pedidos: number;
    unidad: string;
  };
  const pedir = async (q = '', email = 'admin@leche.local') =>
    llamar(`/inventario/por-pedir${q}`, { headers: { 'X-Dev-User': email } });
  const pedido = async (productoId: number, cantidad: number, fecha?: string) => {
    await env.DB.exec("INSERT OR IGNORE INTO clientes (id, nombre) VALUES (1, 'Rosa')");
    const r = await post('/pedidos', {
      tipoEntrega: 'retiro',
      clienteId: 1,
      ...(fecha ? { fechaCompromiso: fecha } : {}),
      items: [{ productoId, cantidad }],
    });
    expect(r.status).toBe(201);
    return ((await r.json()) as { id: number }).id;
  };
  const estado = (id: number, e: string) => post(`/pedidos/${id}/estado`, { estado: e, nota: 'x' });

  it('suma pedidos abiertos, descuenta el stock no vencido y ordena por faltante', async () => {
    await pedido(3, 12000);
    await pedido(3, 13000); // yogurt: 25 L encargados, 20 L vigentes (el vencido no cuenta)
    await pedido(1, 4000); // queso fresco sin lotes
    const r = await pedir();
    expect(r.status).toBe(200);
    const filas = (await r.json()) as Fila[];
    expect(filas).toEqual([
      expect.objectContaining({
        productoId: 3,
        encargado: 25000,
        disponible: 20000,
        faltante: 5000,
        pedidos: 2,
        unidad: 'litro',
      }),
      expect.objectContaining({
        productoId: 1,
        encargado: 4000,
        disponible: 0,
        faltante: 4000,
        pedidos: 1,
        unidad: 'unidad',
      }),
    ]);
  });

  it('el stock vencido no cuenta y el sobrante da faltante 0', async () => {
    await pedido(3, 1000);
    const f = ((await (await pedir()).json()) as Fila[])[0];
    expect(f).toMatchObject({ productoId: 3, disponible: 20000, faltante: 0 });
  });

  it('pedidos cancelados y entregados no cuentan', async () => {
    const a = await pedido(1, 2000);
    const b = await pedido(2, 3000);
    await estado(a, 'cancelado');
    await estado(b, 'confirmado');
    await estado(b, 'preparado');
    await estado(b, 'listo_retiro');
    await crearLote(2, 'Q2', null, 3000, 100);
    expect((await estado(b, 'retirado')).status).toBe(200);
    expect(await (await pedir()).json()).toEqual([]);
  });

  it('hasta incluye fechas <= hasta y las nulas', async () => {
    await pedido(1, 1000, sumarDias(hoy, 1));
    await pedido(1, 2000, sumarDias(hoy, 9));
    await pedido(1, 4000);
    const f = (await (await pedir(`?hasta=${sumarDias(hoy, 3)}`)).json()) as Fila[];
    expect(f).toEqual([expect.objectContaining({ encargado: 5000, pedidos: 2 })]);
    expect((await pedir('?hasta=2026-13-45')).status).toBe(400);
  });

  it('permite admin, ventas y bodega; sin sesión no', async () => {
    expect((await pedir('', 'ventas@leche.local')).status).toBe(200);
    expect((await pedir('', 'almacen@leche.local')).status).toBe(200);
    expect((await llamar('/inventario/por-pedir', { anonimo: true })).status).toBe(401);
  });
});
