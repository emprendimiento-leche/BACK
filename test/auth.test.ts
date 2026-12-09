import { beforeEach, describe, expect, it } from 'vitest';
import { llamar, sembrar } from './helpers.ts';

beforeEach(sembrar);

describe('auth', () => {
  it('en desarrollo usa DEV_USER_EMAIL por defecto', async () => {
    const r = await llamar('/me');
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ email: 'admin@leche.local', rol: 'admin' });
  });

  it('en desarrollo X-Dev-User cambia de usuario (y se normaliza a minúsculas)', async () => {
    const r = await llamar('/me', { headers: { 'X-Dev-User': 'Ventas@Leche.Local' } });
    expect(await r.json()).toMatchObject({ rol: 'ventas' });
  });

  it('usuario inactivo o desconocido da 403', async () => {
    for (const email of ['bodega@leche.local', 'nadie@x.pe']) {
      const r = await llamar('/me', { headers: { 'X-Dev-User': email } });
      expect(r.status).toBe(403);
      expect(await r.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    }
  });

  it('en producción sin JWT da 401 aunque venga X-Dev-User', async () => {
    const r = await llamar('/me', {
      vars: { ENVIRONMENT: 'production' },
      headers: { 'X-Dev-User': 'admin@leche.local' },
    });
    expect(r.status).toBe(401);
  });

  it('JWT inválido da 401', async () => {
    const r = await llamar('/me', {
      vars: {
        ENVIRONMENT: 'production',
        ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com',
        ACCESS_AUD: 'a',
      },
      headers: { 'Cf-Access-Jwt-Assertion': 'no.es.jwt' },
    });
    expect(r.status).toBe(401);
  });

  it('ruta inexistente da 404 NOT_FOUND', async () => {
    const r = await llamar('/nada');
    expect(r.status).toBe(404);
    expect(await r.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });
});

describe('requireRole', () => {
  const ventas = { 'X-Dev-User': 'ventas@leche.local' };
  const nuevo = { sku: 'X-1', nombre: 'X', unidad: 'unidad', precioVenta: 100 };

  it('ventas no puede crear productos (403)', async () => {
    const r = await llamar('/productos', { method: 'POST', json: nuevo, headers: ventas });
    expect(r.status).toBe(403);
  });

  it('ventas sí puede leer', async () => {
    const r = await llamar('/productos', { headers: ventas });
    expect(r.status).toBe(200);
  });

  it('ventas no puede cambiar precios ni crear proveedores', async () => {
    const a = await llamar('/productos/1/precio', {
      method: 'PUT',
      json: { precioVenta: 1 },
      headers: ventas,
    });
    const b = await llamar('/proveedores', {
      method: 'POST',
      json: { nombre: 'P' },
      headers: ventas,
    });
    expect([a.status, b.status]).toEqual([403, 403]);
  });
});
