import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { llamar, sembrar } from './helpers.ts';

const TOKEN = 'a1b2c3d4e5f60718293a4b5c';
const NOMBRE = 'Rosalinda Quispe Huamán';
const TELEFONO = '987123456';
const DIRECCION = 'Av. Los Girasoles 4321, Dpto 502';
const NOTA = 'Dejar con el portero, nota secreta';

const SENSIBLES = [NOMBRE, 'Rosalinda', TELEFONO, DIRECCION, 'Girasoles', NOTA, 'portero'];

async function sembrarPedido() {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO configuracion (clave, valor) VALUES ('nombre_negocio','Lácteos del Valle'),('telefono_negocio','999111222')",
    ),
    env.DB.prepare(
      `INSERT INTO clientes (id, nombre, telefono, email, notas) VALUES (1, ?, ?, 'rosa@correo.pe', 'cliente VIP')`,
    ).bind(NOMBRE, TELEFONO),
    env.DB.prepare(
      `INSERT INTO pedidos (id, cliente_id, tipo_entrega, direccion_entrega, estado, estado_pago, subtotal, descuento,
         costo_envio, total, total_pagado, fecha_compromiso, token_seguimiento, notas, created_by, created_at)
       VALUES (1, 1, 'despacho', ?, 'confirmado', 'parcial', 5000, 0, 500, 5500, 2000, '2026-03-10', ?, ?, 1, '2026-03-01T15:00:00.000Z')`,
    ).bind(DIRECCION, TOKEN, NOTA),
    env.DB.prepare(
      "INSERT INTO pedido_items (pedido_id, producto_id, nombre_producto, unidad, cantidad, precio_unitario, subtotal) VALUES (1, 1, 'Queso fresco', 'unidad', 2000, 2500, 5000)",
    ),
    env.DB.prepare(
      "INSERT INTO pedido_eventos (pedido_id, estado_anterior, estado_nuevo, nota, usuario_id, created_at) VALUES (1, NULL, 'pendiente', 'nota interna', 1, '2026-03-01T15:00:00.000Z'), (1, 'pendiente', 'confirmado', NULL, 2, '2026-03-01T16:00:00.000Z')",
    ),
    env.DB.prepare(
      "INSERT INTO pagos (pedido_id, tipo, metodo, monto, usuario_id) VALUES (1, 'pago', 'efectivo', 2000, 1)",
    ),
  ]);
}

beforeEach(async () => {
  await sembrar();
  await sembrarPedido();
});

// Sin cabeceras de usuario y sin DEV_USER_EMAIL: no hay identidad alguna.
const publico = (token: string, vars: Record<string, string> = {}) =>
  llamar(`/public/seguimiento/${token}`, { vars: { DEV_USER_EMAIL: '', ...vars } });

describe('seguimiento público', () => {
  it('funciona sin credenciales, también en producción', async () => {
    for (const vars of [{}, { ENVIRONMENT: 'production' }] as Record<string, string>[]) {
      const r = await publico(TOKEN, vars);
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('devuelve solo la vista mínima', async () => {
    const r = await publico(TOKEN);
    expect(await r.json()).toEqual({
      pedido: 1,
      tipo: 'despacho',
      estado: 'confirmado',
      estadoLabel: 'Confirmado',
      fechaCompromiso: '2026-03-10',
      total: 5500,
      saldo: 3500,
      resumen: '2 u Queso fresco',
      eventos: [
        { estado: 'pendiente', fecha: '2026-03-01T15:00:00.000Z' },
        { estado: 'confirmado', fecha: '2026-03-01T16:00:00.000Z' },
      ],
      negocio: { nombre: 'Lácteos del Valle', telefono: '999111222' },
    });
  });

  it('no contiene datos del cliente, notas ni dirección (serializado completo)', async () => {
    const texto = await (await publico(TOKEN)).text();
    for (const s of SENSIBLES) expect(texto).not.toContain(s);
    expect(texto).not.toContain('rosa@correo.pe');
    expect(texto).not.toContain(TOKEN);
  });

  it('token inválido o inexistente da el mismo 404 genérico', async () => {
    const cuerpos = [];
    for (const t of ['abc', 'Z'.repeat(24), 'a'.repeat(25), '0'.repeat(24), 'f'.repeat(24)]) {
      const r = await publico(t);
      expect(r.status).toBe(404);
      expect(r.headers.get('cache-control')).toBe('no-store');
      cuerpos.push(await r.text());
    }
    expect(new Set(cuerpos).size).toBe(1);
  });

  it('el resto de las rutas sigue protegido', async () => {
    const vars = { DEV_USER_EMAIL: '', ENVIRONMENT: 'production' };
    for (const ruta of ['/me', '/pedidos/1', '/pedidos/tablero', '/usuarios', '/configuracion']) {
      expect((await llamar(ruta, { vars })).status).toBe(401);
    }
    // En desarrollo sin identidad tampoco entra.
    expect((await llamar('/pedidos/1', { vars: { DEV_USER_EMAIL: '' } })).status).toBe(401);
    // Una ruta pública inexistente sigue siendo 404, no abre nada más.
    expect((await llamar('/public/otra', { vars: { DEV_USER_EMAIL: '' } })).status).toBe(404);
  });

  it('GET /pedidos/:id y el tablero exponen el enlace y el token a usuarios autenticados', async () => {
    const p = (await (await llamar('/pedidos/1')).json()) as { enlaceSeguimiento: string };
    expect(p.enlaceSeguimiento).toBe(`/seguimiento/${TOKEN}`);
    const t = (await (await llamar('/pedidos/tablero')).json()) as { id: number; token: string }[];
    const fila = t.find((x) => x.id === 1);
    expect(fila?.token).toBe(TOKEN);
  });
});
