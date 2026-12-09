import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { llamar, sembrar } from './helpers.ts';

beforeEach(sembrar);

const nuevo = { sku: 'LEC-1', nombre: 'Leche', unidad: 'litro', precioVenta: 450 };
const historial = async () =>
  (await env.DB.prepare('SELECT * FROM producto_precios ORDER BY id').all()).results;

describe('productos CRUD', () => {
  it('crea, lee y deja el precio inicial en el historial', async () => {
    const r = await llamar('/productos', { method: 'POST', json: nuevo });
    expect(r.status).toBe(201);
    const p = (await r.json()) as { id: number; stockMinimo: number; perecible: boolean };
    expect(p).toMatchObject({ sku: 'LEC-1', precioVenta: 450, stockMinimo: 0, perecible: true });
    const h = await historial();
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ producto_id: p.id, precio_anterior: null, precio_nuevo: 450 });
    const g = await llamar(`/productos/${p.id}`);
    expect(g.status).toBe(200);
  });

  it('valida el cuerpo (400)', async () => {
    for (const json of [
      { ...nuevo, unidad: 'galon' },
      { ...nuevo, precioVenta: 10.5 },
      { ...nuevo, precioVenta: -1 },
      { ...nuevo, sku: '' },
    ]) {
      const r = await llamar('/productos', { method: 'POST', json });
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    }
  });

  it('sku duplicado da 409 CONFLICT y no deja historial', async () => {
    const r = await llamar('/productos', { method: 'POST', json: { ...nuevo, sku: 'QSO-1' } });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: { code: 'CONFLICT' } });
    expect(await historial()).toHaveLength(0);
  });

  it('categoría inexistente da 409', async () => {
    const r = await llamar('/productos', { method: 'POST', json: { ...nuevo, categoriaId: 999 } });
    expect(r.status).toBe(409);
  });

  it('PATCH actualiza sin tocar el precio; 404 si no existe', async () => {
    const r = await llamar('/productos/1', {
      method: 'PATCH',
      json: { nombre: 'Queso nuevo', precioVenta: 1 },
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ nombre: 'Queso nuevo', precioVenta: 2500 });
    const x = await llamar('/productos/999', { method: 'PATCH', json: { nombre: 'a' } });
    expect(x.status).toBe(404);
    expect((await llamar('/productos/999')).status).toBe(404);
  });

  it('PATCH vacío da 400', async () => {
    expect((await llamar('/productos/1', { method: 'PATCH', json: {} })).status).toBe(400);
  });
});

describe('precio', () => {
  it('cambia el precio y registra historial con usuario', async () => {
    const r = await llamar('/productos/1/precio', { method: 'PUT', json: { precioVenta: 2800 } });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ precioVenta: 2800 });
    const h = await historial();
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ precio_anterior: 2500, precio_nuevo: 2800, usuario_id: 1 });
  });

  it('precio igual: 200 sin historial', async () => {
    const r = await llamar('/productos/1/precio', { method: 'PUT', json: { precioVenta: 2500 } });
    expect(r.status).toBe(200);
    expect(await historial()).toHaveLength(0);
  });

  it('precio inválido 400, producto inexistente 404', async () => {
    expect(
      (await llamar('/productos/1/precio', { method: 'PUT', json: { precioVenta: -5 } })).status,
    ).toBe(400);
    expect(
      (await llamar('/productos/99/precio', { method: 'PUT', json: { precioVenta: 5 } })).status,
    ).toBe(404);
  });

  it('GET precios: del más reciente al más antiguo, con nombre de usuario', async () => {
    await llamar('/productos/1/precio', { method: 'PUT', json: { precioVenta: 2600 } });
    await llamar('/productos/1/precio', { method: 'PUT', json: { precioVenta: 2700 } });
    const r = await llamar('/productos/1/precios');
    const h = (await r.json()) as { precioNuevo: number; usuarioNombre: string }[];
    expect(h.map((x) => x.precioNuevo)).toEqual([2700, 2600]);
    expect(h[0]?.usuarioNombre).toBe('Admin');
    expect((await llamar('/productos/99/precios')).status).toBe(404);
  });
});

describe('listas', () => {
  type Pagina = {
    items: { id: number; categoriaNombre: string | null }[];
    nextCursor: number | null;
  };

  it('q busca por nombre, sku y código de barras', async () => {
    const ids = async (q: string) =>
      ((await (await llamar(`/productos?q=${q}`)).json()) as Pagina).items.map((i) => i.id);
    expect(await ids('queso')).toEqual([1, 2]);
    expect(await ids('YOG-1')).toEqual([3]);
    expect(await ids('7750003')).toEqual([3]);
    expect(await ids('%25')).toEqual([]);
  });

  it('incluye el nombre de la categoría y filtra por categoriaId/activo', async () => {
    const p = (await (await llamar('/productos?categoriaId=2')).json()) as Pagina;
    expect(p.items).toHaveLength(1);
    expect(p.items[0]?.categoriaNombre).toBe('Yogures');
    await llamar('/productos/1', { method: 'PATCH', json: { activo: false } });
    const a = (await (await llamar('/productos?activo=false')).json()) as Pagina;
    expect(a.items.map((i) => i.id)).toEqual([1]);
  });

  it('pagina por cursor de id', async () => {
    const p1 = (await (await llamar('/productos?limit=2')).json()) as Pagina;
    expect(p1.items.map((i) => i.id)).toEqual([1, 2]);
    expect(p1.nextCursor).toBe(2);
    const p2 = (await (
      await llamar(`/productos?limit=2&cursor=${p1.nextCursor}`)
    ).json()) as Pagina;
    expect(p2.items.map((i) => i.id)).toEqual([3]);
    expect(p2.nextCursor).toBeNull();
  });

  it('limit fuera de rango da 400', async () => {
    expect((await llamar('/productos?limit=101')).status).toBe(400);
  });
});
