import { beforeEach, describe, expect, it } from 'vitest';
import { llamar, sembrar } from './helpers.ts';

beforeEach(sembrar);

const como = (email: string) => ({ 'X-Dev-User': email });
const post = (path: string, json: unknown, email = 'admin@leche.local') =>
  llamar(path, { method: 'POST', json, headers: como(email) });
const patch = (path: string, json: unknown, email = 'admin@leche.local') =>
  llamar(path, { method: 'PATCH', json, headers: como(email) });

type Cliente = {
  id: number;
  nombre: string;
  pedidosCount: number;
  direcciones: { id: number; direccion: string; principal: boolean }[];
};

describe('clientes', () => {
  it('con dirección inicial, queda como principal; cambiar de principal desmarca la anterior', async () => {
    const r = await post('/clientes', {
      nombre: 'Rosa Quispe',
      telefono: '999111222',
      documentoTipo: 'DNI',
      documento: '12345678',
      direccion: { direccion: 'Av. Lima 123', distrito: 'Miraflores' },
    });
    expect(r.status).toBe(201);
    const c = (await r.json()) as Cliente;
    expect(c.direcciones).toHaveLength(1);
    expect(c.direcciones[0]?.principal).toBe(true);

    const r2 = await post(`/clientes/${c.id}/direcciones`, { direccion: 'Jr. Cusco 45' });
    const c2 = (await r2.json()) as Cliente;
    expect(c2.direcciones.map((d) => d.principal)).toEqual([true, false]);
    const segunda = c2.direcciones[1];
    const r3 = await patch(`/clientes/${c.id}/direcciones/${segunda?.id}`, { principal: true });
    const c3 = (await r3.json()) as Cliente;
    expect(c3.direcciones.filter((d) => d.principal).map((d) => d.direccion)).toEqual([
      'Jr. Cusco 45',
    ]);

    const r4 = await patch(`/clientes/${c.id}/direcciones/${segunda?.id}`, { activo: false });
    const c4 = (await r4.json()) as Cliente;
    expect(c4.direcciones.map((d) => d.direccion)).toEqual(['Av. Lima 123']);
  });

  it('valida el documento y rechaza duplicados con 409', async () => {
    expect(
      (await post('/clientes', { nombre: 'A', documentoTipo: 'DNI', documento: '123' })).status,
    ).toBe(400);
    expect(
      (await post('/clientes', { nombre: 'A', documentoTipo: 'RUC', documento: '12345678' }))
        .status,
    ).toBe(400);
    expect((await post('/clientes', { nombre: 'A', documento: '12345678' })).status).toBe(400);
    expect(
      (await post('/clientes', { nombre: 'A', documentoTipo: 'CE', documento: 'AB1234567' }))
        .status,
    ).toBe(201);
    const dup = await post('/clientes', {
      nombre: 'B',
      documentoTipo: 'CE',
      documento: 'AB1234567',
    });
    expect(dup.status).toBe(409);
  });

  it('lista con búsqueda y dirección principal; bodega solo lee', async () => {
    await post('/clientes', {
      nombre: 'Bodega Don Pepe',
      telefono: '988777666',
      direccion: { direccion: 'Calle 1', distrito: 'Surco' },
    });
    await post('/clientes', { nombre: 'Otra', telefono: '911' });
    const r = await llamar('/clientes?q=988777', { headers: como('almacen@leche.local') });
    const body = (await r.json()) as { items: { nombre: string; direccionPrincipal: string }[] };
    expect(body.items.map((i) => [i.nombre, i.direccionPrincipal])).toEqual([
      ['Bodega Don Pepe', 'Calle 1'],
    ]);
    expect((await post('/clientes', { nombre: 'X' }, 'almacen@leche.local')).status).toBe(403);
    expect((await patch('/clientes/1', { nombre: 'Y' }, 'almacen@leche.local')).status).toBe(403);
  });

  it('PATCH actualiza y desactiva; 404 si no existe', async () => {
    const c = (await (await post('/clientes', { nombre: 'Z' })).json()) as Cliente;
    const r = await patch(`/clientes/${c.id}`, { nombre: 'Zeta', activo: false });
    expect(((await r.json()) as Cliente).nombre).toBe('Zeta');
    expect((await patch('/clientes/999', { nombre: 'N' })).status).toBe(404);
  });
});
