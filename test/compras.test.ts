import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hoyLima, sumarDias } from '../src/contract/index.ts';
import { llamar, lotesDescuadrados, sembrar } from './helpers.ts';

beforeEach(async () => {
  await sembrar();
  await env.DB.prepare(
    "INSERT INTO proveedores (nombre, activo) VALUES ('Establo',1),('Cerrado',0)",
  ).run();
});

const hoy = hoyLima();
const venc = sumarDias(hoy, 10);
const como = (email: string) => ({ 'X-Dev-User': email });
const comprar = (json: unknown, email = 'admin@leche.local') =>
  llamar('/compras', { method: 'POST', json, headers: como(email) });
const anular = (id: number, email = 'admin@leche.local') =>
  llamar(`/compras/${id}/anular`, {
    method: 'POST',
    json: { motivo: 'Error de digitación' },
    headers: como(email),
  });

// Producto 1 y 2: unidad, perecibles; producto 3: litro.
const items3 = [
  { productoId: 3, cantidad: 50500, costoUnitario: 300, fechaVencimiento: venc },
  {
    productoId: 1,
    cantidad: 3000,
    costoUnitario: 1200,
    fechaVencimiento: venc,
    codigoLote: 'Q-77',
  },
  { productoId: 3, cantidad: 333, costoUnitario: 333, fechaVencimiento: venc },
];
const base = { proveedorId: 1, fecha: hoy, numeroDocumento: 'F001-1', items: items3 };

type Compra = {
  id: number;
  total: number;
  estado: string;
  items: { codigoLote: string; subtotal: number; loteId: number }[];
};
const cuenta = async (t: string) =>
  ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()) as { n: number }).n;

describe('POST /compras', () => {
  it('con 3 items crea lotes y movimientos coherentes y el total cuadra', async () => {
    const r = await comprar(base);
    expect(r.status).toBe(201);
    const c = (await r.json()) as Compra;
    const subs = [15150, 3600, 111]; // round(333*333/1000)=111
    expect(c.items.map((i) => i.subtotal)).toEqual(subs);
    expect(c.total).toBe(subs.reduce((a, b) => a + b));
    expect(c.items.map((i) => i.codigoLote)).toEqual([
      `L${hoy.replaceAll('-', '')}-YOG-1`,
      'Q-77',
      `L${hoy.replaceAll('-', '')}-YOG-1`,
    ]);
    expect(await cuenta('lotes')).toBe(3);
    const movs = (
      await env.DB.prepare('SELECT * FROM movimientos_inventario ORDER BY lote_id').all()
    ).results;
    expect(movs).toHaveLength(3);
    for (const m of movs) {
      expect(m).toMatchObject({
        tipo: 'entrada_compra',
        referencia_tipo: 'compra',
        referencia_id: c.id,
        usuario_id: 1,
      });
    }
    const ls = (await env.DB.prepare('SELECT * FROM lotes ORDER BY id').all()).results;
    expect(ls.map((l) => l.compra_item_id)).toEqual([1, 2, 3]);
    expect(ls.map((l) => l.cantidad_actual)).toEqual([50500, 3000, 333]);
    expect(await lotesDescuadrados()).toEqual([]);
    const g = (await (await llamar(`/compras/${c.id}`)).json()) as Compra;
    expect(g.items.every((i) => i.loteId > 0)).toBe(true);
  });

  it('dos compras seguidas no mezclan items entre sí', async () => {
    await comprar(base);
    await comprar({ ...base, items: [items3[0]] });
    const r = (
      await env.DB.prepare(
        'SELECT compra_id, COUNT(*) n FROM compra_items GROUP BY compra_id',
      ).all()
    ).results;
    expect(r.map((x) => x.n)).toEqual([3, 1]);
    expect(await cuenta('lotes')).toBe(4);
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('producto o proveedor inactivo da 422 y no escribe nada', async () => {
    await env.DB.prepare('UPDATE productos SET activo = 0 WHERE id = 1').run();
    let r = await comprar(base);
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: { code: 'PRODUCTO_INACTIVO' } });
    r = await comprar({ ...base, proveedorId: 2, items: [items3[0]] });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: { code: 'PROVEEDOR_INACTIVO' } });
    expect(await cuenta('compras')).toBe(0);
  });

  it('validaciones: perecible sin vencimiento, unidad con fracción, fecha futura, vencida', async () => {
    const un = { productoId: 1, cantidad: 1000, costoUnitario: 1, fechaVencimiento: venc };
    for (const json of [
      { ...base, items: [{ ...un, fechaVencimiento: undefined }] },
      { ...base, items: [{ ...un, cantidad: 1500 }] },
      { ...base, fecha: sumarDias(hoy, 1), items: [un] },
      { ...base, items: [{ ...un, fechaVencimiento: sumarDias(hoy, -1) }] },
      { ...base, items: [] },
      { ...base, items: [{ ...un, cantidad: 0 }] },
    ]) {
      const r = await comprar(json);
      expect(r.status).toBe(400);
    }
    expect(await cuenta('compras')).toBe(0);
  });

  it('no perecible no exige vencimiento', async () => {
    await env.DB.prepare('UPDATE productos SET perecible = 0 WHERE id = 1').run();
    const r = await comprar({
      ...base,
      items: [{ productoId: 1, cantidad: 1000, costoUnitario: 5 }],
    });
    expect(r.status).toBe(201);
  });

  it('proveedor o producto inexistente da 404', async () => {
    expect((await comprar({ ...base, proveedorId: 99 })).status).toBe(404);
    expect((await comprar({ ...base, items: [{ ...items3[0], productoId: 99 }] })).status).toBe(
      404,
    );
  });

  it('roles: ventas 403, bodega puede', async () => {
    expect((await comprar(base, 'ventas@leche.local')).status).toBe(403);
    expect((await comprar(base, 'almacen@leche.local')).status).toBe(201);
    expect((await llamar('/compras', { headers: como('ventas@leche.local') })).status).toBe(200);
  });
});

describe('GET /compras', () => {
  it('lista con proveedor, items y total; filtra y pagina', async () => {
    await comprar(base);
    await comprar({ ...base, items: [items3[0]] });
    const l = (await (await llamar('/compras')).json()) as {
      items: { id: number; proveedorNombre: string; itemsCount: number; total: number }[];
      nextCursor: number | null;
    };
    expect(l.items.map((c) => c.id)).toEqual([2, 1]);
    expect(l.items[1]).toMatchObject({ proveedorNombre: 'Establo', itemsCount: 3, total: 18861 });
    const p = (await (await llamar('/compras?limit=1')).json()) as typeof l;
    expect(p.nextCursor).toBe(2);
    const p2 = (await (await llamar('/compras?limit=1&cursor=2')).json()) as typeof l;
    expect(p2.items.map((c) => c.id)).toEqual([1]);
    const f = (await (await llamar('/compras?estado=anulada')).json()) as typeof l;
    expect(f.items).toHaveLength(0);
    expect((await llamar('/compras/99')).status).toBe(404);
  });
});

describe('POST /compras/:id/anular', () => {
  it('compra limpia: stock en 0, movimientos negativos, estado anulada', async () => {
    const c = (await (await comprar(base)).json()) as Compra;
    const r = await anular(c.id);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      estado: 'anulada',
      motivoAnulacion: 'Error de digitación',
      anuladaPor: 1,
    });
    const ls = (await env.DB.prepare('SELECT cantidad_actual FROM lotes').all()).results;
    expect(ls.every((l) => l.cantidad_actual === 0)).toBe(true);
    const neg = (
      await env.DB.prepare(
        "SELECT * FROM movimientos_inventario WHERE tipo='anulacion_compra'",
      ).all()
    ).results;
    expect(neg).toHaveLength(3);
    expect(neg.map((m) => m.cantidad)).toEqual([-50500, -3000, -333]);
    expect(await lotesDescuadrados()).toEqual([]);
    const s = (await (await llamar('/inventario/stock')).json()) as { fisico: number }[];
    expect(s.every((x) => x.fisico === 0)).toBe(true);
    // segunda vez: ya anulada
    expect((await anular(c.id)).status).toBe(409);
  });

  it('con una merma sobre un lote da 409 COMPRA_CON_MOVIMIENTOS y no cambia nada', async () => {
    const c = (await (await comprar(base)).json()) as Compra;
    const m = await llamar('/inventario/mermas', {
      method: 'POST',
      json: { loteId: 1, cantidad: 500, motivo: 'Derrame' },
    });
    expect(m.status).toBe(201);
    const r = await anular(c.id);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: { code: 'COMPRA_CON_MOVIMIENTOS' } });
    const row = await env.DB.prepare('SELECT estado FROM compras WHERE id = ?').bind(c.id).first();
    expect(row).toMatchObject({ estado: 'registrada' });
    expect(await cuenta('movimientos_inventario')).toBe(4);
    expect(await lotesDescuadrados()).toEqual([]);
  });

  it('solo admin; motivo mínimo; 404', async () => {
    const c = (await (await comprar(base)).json()) as Compra;
    expect((await anular(c.id, 'almacen@leche.local')).status).toBe(403);
    expect((await anular(c.id, 'ventas@leche.local')).status).toBe(403);
    const corto = await llamar(`/compras/${c.id}/anular`, {
      method: 'POST',
      json: { motivo: 'no' },
    });
    expect(corto.status).toBe(400);
    expect((await anular(99)).status).toBe(404);
  });
});
