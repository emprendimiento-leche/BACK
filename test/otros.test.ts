import { beforeEach, describe, expect, it } from 'vitest';
import { llamar, sembrar } from './helpers.ts';

beforeEach(sembrar);

describe('configuración y categorías', () => {
  it('configuración devuelve objeto clave:valor', async () => {
    expect(await (await llamar('/configuracion')).json()).toEqual({ moneda: 'PEN' });
  });

  it('crea, renombra y desactiva categorías; nombre duplicado 409', async () => {
    const c = await llamar('/categorias', { method: 'POST', json: { nombre: 'Mantequillas' } });
    expect(c.status).toBe(201);
    const { id } = (await c.json()) as { id: number };
    const u = await llamar(`/categorias/${id}`, { method: 'PATCH', json: { activo: false } });
    expect(await u.json()).toMatchObject({ nombre: 'Mantequillas', activo: false });
    const d = await llamar('/categorias', { method: 'POST', json: { nombre: 'Quesos' } });
    expect(d.status).toBe(409);
    expect(
      (await llamar('/categorias/99', { method: 'PATCH', json: { nombre: 'a' } })).status,
    ).toBe(404);
    const l = (await (await llamar('/categorias?q=ques')).json()) as { items: unknown[] };
    expect(l.items).toHaveLength(1);
  });
});

describe('proveedores', () => {
  it('crea con RUC válido y email en minúsculas', async () => {
    const r = await llamar('/proveedores', {
      method: 'POST',
      json: { nombre: 'Ganadera', documento: '20123456789', email: 'Ventas@Ganadera.PE' },
    });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({
      documento: '20123456789',
      email: 'ventas@ganadera.pe',
      activo: true,
    });
  });

  it('RUC inválido 400; nombre ausente 400', async () => {
    expect(
      (await llamar('/proveedores', { method: 'POST', json: { nombre: 'X', documento: '123' } }))
        .status,
    ).toBe(400);
    expect((await llamar('/proveedores', { method: 'POST', json: {} })).status).toBe(400);
  });

  it('GET, PATCH, 404 y búsqueda con cursor', async () => {
    for (const nombre of ['Alfa', 'Beta', 'Alpha Sur']) {
      await llamar('/proveedores', { method: 'POST', json: { nombre } });
    }
    const p1 = (await (await llamar('/proveedores?limit=2')).json()) as {
      items: { id: number }[];
      nextCursor: number | null;
    };
    expect(p1.items).toHaveLength(2);
    const p2 = (await (await llamar(`/proveedores?limit=2&cursor=${p1.nextCursor}`)).json()) as {
      items: unknown[];
      nextCursor: number | null;
    };
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    const q = (await (await llamar('/proveedores?q=alp')).json()) as { items: unknown[] };
    expect(q.items).toHaveLength(1);
    const id = p1.items[0]?.id;
    const u = await llamar(`/proveedores/${id}`, {
      method: 'PATCH',
      json: { telefono: '999', activo: false },
    });
    expect(await u.json()).toMatchObject({ telefono: '999', activo: false });
    expect((await llamar('/proveedores/99')).status).toBe(404);
    expect((await llamar(`/proveedores/${id}`)).status).toBe(200);
  });
});
