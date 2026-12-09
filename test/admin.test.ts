import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../src/lib/db.ts';
import * as usuarios from '../src/modules/usuarios/service.ts';
import { llamar, sembrar, sembrarLotes } from './helpers.ts';

const ADMIN = { 'X-Dev-User': 'admin@leche.local' };
const VENTAS = { 'X-Dev-User': 'ventas@leche.local' };
const BODEGA = { 'X-Dev-User': 'almacen@leche.local' };

type Usuario = { id: number; email: string; nombre: string; rol: string; activo: boolean };
type Audit = {
  id: number;
  entidad: string;
  entidadId: string | null;
  accion: string;
  datos: { antes?: Record<string, unknown>; despues?: Record<string, unknown> } | null;
  usuarioNombre: string;
};
const json = async <T>(r: Response) => (await r.json()) as T;
const auditoria = async (q = '') =>
  json<{ items: Audit[]; nextCursor: number | null }>(
    await llamar(`/auditoria${q}`, { headers: ADMIN }),
  );
const PASS = 'temporal-12345';
const crear = (body: unknown, headers: Record<string, string> = ADMIN) =>
  llamar('/usuarios', { method: 'POST', json: body, headers });
const patch = (id: number, body: unknown, headers: Record<string, string> = ADMIN) =>
  llamar(`/usuarios/${id}`, { method: 'PATCH', json: body, headers });

beforeEach(sembrar);

describe('usuarios', () => {
  it('lista, crea (email en minúsculas), edita y audita', async () => {
    expect((await json<Usuario[]>(await llamar('/usuarios', { headers: ADMIN }))).length).toBe(4);

    const r = await crear({
      email: '  Nuevo@Leche.LOCAL ',
      nombre: 'Nuevo',
      rol: 'ventas',
      passwordTemporal: PASS,
    });
    expect(r.status).toBe(201);
    const u = await json<Usuario>(r);
    expect(u).toMatchObject({ email: 'nuevo@leche.local', rol: 'ventas', activo: true });

    const e = await json<Usuario>(await patch(u.id, { nombre: 'Nuevo 2', rol: 'bodega' }));
    expect(e).toMatchObject({ nombre: 'Nuevo 2', rol: 'bodega' });
    const d = await json<Usuario>(await patch(u.id, { activo: false }));
    expect(d.activo).toBe(false);

    const { items } = await auditoria('?entidad=usuario');
    expect(items.map((a) => a.accion)).toEqual(['desactivar', 'actualizar', 'crear']); // más reciente primero
    expect(items[0]).toMatchObject({ entidadId: String(u.id), usuarioNombre: 'Admin' });
    expect(items[1]?.datos).toEqual({
      antes: { nombre: 'Nuevo', rol: 'ventas' },
      despues: { nombre: 'Nuevo 2', rol: 'bodega' },
    });
    expect(items[0]?.datos).toEqual({ antes: { activo: true }, despues: { activo: false } });
  });

  it('email duplicado da 409 y no deja auditoría', async () => {
    const r = await crear({
      email: 'VENTAS@leche.local',
      nombre: 'Otro',
      rol: 'ventas',
      passwordTemporal: PASS,
    });
    expect(r.status).toBe(409);
    expect((await auditoria()).items).toEqual([]);
  });

  it('valida el cuerpo y el id', async () => {
    expect(
      (await crear({ email: 'no-es-correo', nombre: 'X', rol: 'ventas', passwordTemporal: PASS }))
        .status,
    ).toBe(400);
    expect(
      (await crear({ email: 'a@b.pe', nombre: 'X', rol: 'dueño', passwordTemporal: PASS })).status,
    ).toBe(400);
    expect((await patch(2, {})).status).toBe(400);
    expect((await patch(999, { nombre: 'X' })).status).toBe(404);
  });

  it('un admin no puede desactivarse ni quitarse el rol a sí mismo (422)', async () => {
    // Con otro admin activo, para aislar la regla de "sí mismo".
    await crear({
      email: 'otro@leche.local',
      nombre: 'Otro',
      rol: 'admin',
      passwordTemporal: PASS,
    });
    for (const body of [{ activo: false }, { rol: 'ventas' }]) {
      const r = await patch(1, body);
      expect(r.status).toBe(422);
      expect(await json<{ error: { code: string } }>(r)).toMatchObject({
        error: { code: 'NO_PERMITIDO_SOBRE_SI_MISMO' },
      });
    }
    // Cambiar su propio nombre sí se permite.
    expect((await patch(1, { nombre: 'Jefe' })).status).toBe(200);
  });

  it('puede quitarle el rol a otro admin si queda alguno activo', async () => {
    const otro = await json<Usuario>(
      await crear({
        email: 'otro@leche.local',
        nombre: 'Otro',
        rol: 'admin',
        passwordTemporal: PASS,
      }),
    );
    expect((await patch(otro.id, { rol: 'ventas' })).status).toBe(200);
  });

  it('no deja el sistema sin admins activos (422 ULTIMO_ADMIN), validado en la sentencia', async () => {
    // Un actor que no es el admin (p. ej. una carrera): el UPDATE condicionado no se aplica.
    const actor = {
      id: 99,
      email: 'x',
      nombre: 'X',
      rol: 'admin' as const,
      debeCambiarPassword: false,
    };
    const db = createDb(env.DB);
    for (const cambio of [{ activo: false }, { rol: 'ventas' as const }]) {
      await expect(usuarios.actualizar(db, 1, cambio, actor)).rejects.toMatchObject({
        code: 'ULTIMO_ADMIN',
        status: 422,
      });
    }
    const u = await env.DB.prepare('SELECT rol, activo FROM usuarios WHERE id = 1').first();
    expect(u).toEqual({ rol: 'admin', activo: 1 });
    expect((await auditoria()).items).toEqual([]);
  });

  it('ventas y bodega reciben 403', async () => {
    for (const h of [VENTAS, BODEGA]) {
      expect((await llamar('/usuarios', { headers: h })).status).toBe(403);
      expect(
        (await crear({ email: 'a@b.pe', nombre: 'X', rol: 'ventas', passwordTemporal: PASS }, h))
          .status,
      ).toBe(403);
      expect((await patch(2, { nombre: 'X' }, h)).status).toBe(403);
      expect((await llamar('/auditoria', { headers: h })).status).toBe(403);
    }
  });
});

describe('configuración', () => {
  const put = (body: unknown, headers: Record<string, string> = ADMIN) =>
    llamar('/configuracion', { method: 'PUT', json: body, headers });

  it('clave desconocida da 400 y no escribe nada', async () => {
    const r = await put({ nombre_negocio: 'Lácteos', clave_rara: 'x' });
    expect(r.status).toBe(400);
    const c = await json<Record<string, string>>(await llamar('/configuracion'));
    expect(c).toEqual({ moneda: 'PEN' });
  });

  it('valida teléfono, días y largo de plantillas; nombre es obligatorio', async () => {
    expect((await put({})).status).toBe(400);
    expect((await put({ nombre_negocio: 'X', telefono_negocio: '12345' })).status).toBe(400);
    expect((await put({ nombre_negocio: 'X', dias_por_vencer: 0 })).status).toBe(400);
    expect((await put({ nombre_negocio: 'X', dias_por_vencer: 31 })).status).toBe(400);
    expect((await put({ nombre_negocio: 'X', wa_cobro: 'a'.repeat(501) })).status).toBe(400);
  });

  it('hace upsert, audita solo lo que cambió y no audita si nada cambió', async () => {
    const r = await put({
      nombre_negocio: 'Lácteos Andinos',
      telefono_negocio: '987654321',
      dias_por_vencer: 5,
    });
    expect(r.status).toBe(200);
    expect(await json<Record<string, string>>(r)).toMatchObject({
      moneda: 'PEN',
      nombre_negocio: 'Lácteos Andinos',
      telefono_negocio: '987654321',
      dias_por_vencer: '5',
    });

    await put({
      nombre_negocio: 'Lácteos Andinos',
      dias_por_vencer: 7,
      wa_cobro: 'Hola {cliente}',
    });
    const c = await json<Record<string, string>>(
      await llamar('/configuracion', { headers: VENTAS }),
    );
    expect(c).toMatchObject({ dias_por_vencer: '7', wa_cobro: 'Hola {cliente}' });

    // Sin cambios reales: no hay fila nueva.
    await put({ nombre_negocio: 'Lácteos Andinos', dias_por_vencer: 7 });
    const { items } = await auditoria('?entidad=configuracion');
    expect(items).toHaveLength(2);
    expect(items[0]?.datos).toEqual({
      antes: { dias_por_vencer: '5', wa_cobro: null },
      despues: { dias_por_vencer: '7', wa_cobro: 'Hola {cliente}' },
    });
    expect(items[1]?.datos?.despues).toMatchObject({ nombre_negocio: 'Lácteos Andinos' });
    expect(items[0]?.accion).toBe('actualizar');
  });

  it('solo admin escribe; todos los roles leen', async () => {
    expect((await put({ nombre_negocio: 'X' }, VENTAS)).status).toBe(403);
    expect((await llamar('/configuracion', { headers: BODEGA })).status).toBe(200);
  });

  it('dias_por_vencer cambia el estado por_vencer del inventario', async () => {
    await sembrarLotes(); // por vencer en +2 días, vigente en +30
    const lista = async () =>
      (
        await json<{ codigoLote: string }[]>(
          await llamar('/inventario/lotes?estado=por_vencer', { headers: ADMIN }),
        )
      ).map((l) => l.codigoLote);
    expect(await lista()).toEqual(['Y-POR-VENCER']); // 3 días por defecto
    await put({ nombre_negocio: 'X', dias_por_vencer: 1 });
    expect(await lista()).toEqual([]);
    await put({ nombre_negocio: 'X', dias_por_vencer: 30 });
    expect((await lista()).sort()).toEqual(['Y-POR-VENCER', 'Y-VIGENTE']);
  });
});

describe('contraseñas de usuarios', () => {
  const restablecer = (id: number, body: unknown, headers: Record<string, string> = ADMIN) =>
    llamar(`/usuarios/${id}/restablecer-password`, { method: 'POST', json: body, headers });
  const login = (email: string, password: string) =>
    llamar('/auth/login', { method: 'POST', json: { email, password }, anonimo: true });

  it('crear exige passwordTemporal (min 10) y el usuario queda obligado a cambiarla', async () => {
    const base = { email: 'nuevo@leche.local', nombre: 'Nuevo', rol: 'ventas' };
    expect((await crear(base)).status).toBe(400);
    expect((await crear({ ...base, passwordTemporal: 'corta' })).status).toBe(400);
    const r = await crear({ ...base, passwordTemporal: PASS });
    expect(r.status).toBe(201);
    const cuerpo = await json<Record<string, unknown>>(r);
    expect(cuerpo.debeCambiarPassword).toBe(true);
    expect(cuerpo).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(await json(await llamar('/usuarios', { headers: ADMIN })))).not.toContain(
      'pbkdf2',
    );

    const l = await login('nuevo@leche.local', PASS);
    expect(l.status).toBe(200);
    expect(await json(l)).toMatchObject({ user: { debeCambiarPassword: true } });

    const a = await auditoria('?entidad=usuario');
    expect(JSON.stringify(a)).not.toMatch(/pbkdf2|temporal-12345/);
  });

  it('restablecer: hash nuevo, bandera, limpia bloqueo y borra sus sesiones', async () => {
    const entrada = await login('ventas@leche.local', 'leche12345');
    expect(entrada.status).toBe(200);
    await env.DB.prepare(
      "UPDATE usuarios SET intentos_fallidos = 2, bloqueado_hasta = '2999-01-01T00:00:00.000Z' WHERE id = 2",
    ).run();

    const r = await restablecer(2, { passwordTemporal: 'otra-temporal-1' });
    expect(r.status).toBe(200);
    expect(await json<Usuario>(r)).toMatchObject({ id: 2, debeCambiarPassword: true });
    const fila = await env.DB.prepare(
      'SELECT intentos_fallidos AS n, bloqueado_hasta AS b, debe_cambiar_password AS d FROM usuarios WHERE id = 2',
    ).first();
    expect(fila).toEqual({ n: 0, b: null, d: 1 });
    expect(
      (
        await env.DB.prepare('SELECT COUNT(*) AS n FROM sesiones WHERE usuario_id = 2').first<{
          n: number;
        }>()
      )?.n,
    ).toBe(0);
    expect((await login('ventas@leche.local', 'leche12345')).status).toBe(401);
    expect((await login('ventas@leche.local', 'otra-temporal-1')).status).toBe(200);

    const { items } = await auditoria('?entidad=usuario');
    expect(items[0]).toMatchObject({ accion: 'actualizar', entidadId: '2' });
    expect(JSON.stringify(items)).not.toMatch(/pbkdf2|otra-temporal-1/);
  });

  it('restablecer valida el cuerpo, el id y el rol', async () => {
    expect((await restablecer(2, { passwordTemporal: 'corta' })).status).toBe(400);
    expect((await restablecer(999, { passwordTemporal: PASS })).status).toBe(404);
    for (const h of [VENTAS, BODEGA]) {
      expect((await restablecer(2, { passwordTemporal: PASS }, h)).status).toBe(403);
    }
  });
});

describe('auditoría', () => {
  it('pagina con cursor, de la más reciente a la más antigua', async () => {
    for (const n of [1, 2, 3]) {
      await crear({
        email: `u${n}@leche.local`,
        nombre: `U${n}`,
        rol: 'ventas',
        passwordTemporal: PASS,
      });
    }
    const p1 = await auditoria('?limit=2');
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await auditoria(`?limit=2&cursor=${p1.nextCursor}`);
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect((await auditoria('?entidad=configuracion')).items).toEqual([]);
    expect((await llamar('/auditoria?entidad=otra', { headers: ADMIN })).status).toBe(400);
  });
});
