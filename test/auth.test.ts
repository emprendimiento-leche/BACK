import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/password.ts';
import { sha256Hex } from '../src/lib/session.ts';
import { llamar, PASSWORD_SEED, sembrar } from './helpers.ts';

beforeEach(sembrar);

type Resp = { error?: { code: string; message: string }; user?: Record<string, unknown> };
const json = async (r: Response) => (await r.json()) as Resp;
const login = (email: string, password: string, headers?: Record<string, string>) =>
  llamar('/auth/login', { method: 'POST', json: { email, password }, anonimo: true, headers });

/** Valor `leche_sesion=...` de la cabecera Set-Cookie. */
const cookieDe = (r: Response) =>
  /leche_sesion=([^;]*)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
const conCookie = (token: string) => ({ Cookie: `leche_sesion=${token}` });

async function sesion(email = 'admin@leche.local') {
  const r = await login(email, PASSWORD_SEED);
  const token = cookieDe(r);
  if (!token) throw new Error('sin cookie');
  return { token, headers: conCookie(token) };
}

const total = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;

describe('login', () => {
  it('ok: cookie HttpOnly y sesión guardada como hash (no el token)', async () => {
    const r = await login(' Admin@Leche.Local ', PASSWORD_SEED);
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({
      user: {
        id: 1,
        email: 'admin@leche.local',
        nombre: 'Admin',
        rol: 'admin',
        debeCambiarPassword: false,
      },
    });
    const set = r.headers.get('set-cookie') ?? '';
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Strict/i);
    expect(set).toMatch(/Path=\//);
    expect(set).toMatch(/Max-Age=2592000/);
    expect(set).not.toMatch(/Secure/i); // desarrollo (http local)

    const token = cookieDe(r) ?? '';
    expect(token.length).toBeGreaterThanOrEqual(43);
    const fila = await env.DB.prepare('SELECT token_hash FROM sesiones').first<{
      token_hash: string;
    }>();
    expect(fila?.token_hash).toBe(await sha256Hex(token));
    expect(fila?.token_hash).not.toBe(token);

    const me = await llamar('/me', { headers: conCookie(token) });
    expect(await me.json()).toMatchObject({
      email: 'admin@leche.local',
      debeCambiarPassword: false,
    });
  });

  it('en producción la cookie lleva Secure', async () => {
    const r = await llamar('/auth/login', {
      method: 'POST',
      json: { email: 'admin@leche.local', password: PASSWORD_SEED },
      anonimo: true,
      vars: { ENVIRONMENT: 'production' },
    });
    expect(r.headers.get('set-cookie')).toMatch(/Secure/i);
  });

  it('contraseña mala y usuario inexistente dan el mismo 401', async () => {
    const a = await login('admin@leche.local', 'incorrecta-123');
    const b = await login('nadie@leche.local', 'incorrecta-123');
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    const [ja, jb] = [await json(a), await json(b)];
    expect(ja).toEqual(jb);
    expect(ja.error).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: 'Correo o contraseña incorrectos',
    });
  });

  it('usuario inactivo o sin hash da el mismo 401', async () => {
    await env.DB.prepare(
      "UPDATE usuarios SET password_hash = NULL WHERE email = 'ventas@leche.local'",
    ).run();
    for (const email of ['bodega@leche.local', 'ventas@leche.local']) {
      const r = await login(email, PASSWORD_SEED);
      expect(r.status).toBe(401);
      expect((await json(r)).error?.code).toBe('INVALID_CREDENTIALS');
    }
  });

  it('el 5.º intento fallido bloquea 15 minutos y responde 429 aunque la clave sea correcta', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await login('ventas@leche.local', 'mala-clave-1')).status).toBe(401);
    }
    const fila = await env.DB.prepare(
      "SELECT intentos_fallidos AS n, bloqueado_hasta AS b FROM usuarios WHERE email = 'ventas@leche.local'",
    ).first<{ n: number; b: string }>();
    expect(fila?.n).toBe(0);
    const minutos = (Date.parse(fila?.b ?? '') - Date.now()) / 60_000;
    expect(minutos).toBeGreaterThan(14);
    expect(minutos).toBeLessThanOrEqual(15);

    const r = await login('ventas@leche.local', PASSWORD_SEED);
    expect(r.status).toBe(429);
    expect((await json(r)).error?.code).toBe('ACCOUNT_LOCKED');
    expect(await total('SELECT COUNT(*) AS n FROM sesiones')).toBe(0);
  });

  it('pasado el bloqueo se puede entrar y se limpian los intentos', async () => {
    await env.DB.prepare(
      "UPDATE usuarios SET intentos_fallidos = 3, bloqueado_hasta = '2020-01-01T00:00:00.000Z' WHERE email = 'ventas@leche.local'",
    ).run();
    expect((await login('ventas@leche.local', PASSWORD_SEED)).status).toBe(200);
    const fila = await env.DB.prepare(
      "SELECT intentos_fallidos AS n, bloqueado_hasta AS b FROM usuarios WHERE email = 'ventas@leche.local'",
    ).first();
    expect(fila).toEqual({ n: 0, b: null });
  });

  it('re-hashea si el hash guardado tiene menos iteraciones y borra sesiones vencidas', async () => {
    const viejo = await hashPassword(PASSWORD_SEED, 1000);
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE usuarios SET password_hash = ? WHERE email = 'admin@leche.local'",
      ).bind(viejo),
      env.DB.prepare(
        "INSERT INTO sesiones (usuario_id, token_hash, expires_at) VALUES (1, 'vencida', '2020-01-01T00:00:00.000Z')",
      ),
    ]);
    expect((await login('admin@leche.local', PASSWORD_SEED)).status).toBe(200);
    const u = await env.DB.prepare('SELECT password_hash AS h FROM usuarios WHERE id = 1').first<{
      h: string;
    }>();
    expect(u?.h.startsWith('pbkdf2-sha256$10000$')).toBe(true);
    expect(await total("SELECT COUNT(*) AS n FROM sesiones WHERE token_hash = 'vencida'")).toBe(0);
  });

  it('valida el cuerpo (400)', async () => {
    expect((await login('no-es-correo', 'x')).status).toBe(400);
    expect((await login('admin@leche.local', '')).status).toBe(400);
  });
});

describe('sesión', () => {
  it('sin cookie ni X-Dev-User da 401 "Inicia sesión"', async () => {
    const r = await llamar('/me', { anonimo: true });
    expect(r.status).toBe(401);
    expect((await json(r)).error).toMatchObject({ code: 'UNAUTHORIZED', message: 'Inicia sesión' });
  });

  it('logout invalida la sesión y limpia la cookie', async () => {
    const { token, headers } = await sesion();
    const r = await llamar('/auth/logout', { method: 'POST', headers });
    expect(r.status).toBe(204);
    expect(r.headers.get('set-cookie')).toMatch(/leche_sesion=;|Max-Age=0/i);
    expect(await total('SELECT COUNT(*) AS n FROM sesiones')).toBe(0);
    expect((await llamar('/me', { headers: conCookie(token) })).status).toBe(401);
    // Sin sesión también responde bien.
    expect((await llamar('/auth/logout', { method: 'POST', anonimo: true })).status).toBe(204);
  });

  it('sesión vencida da 401', async () => {
    const { headers } = await sesion();
    await env.DB.prepare("UPDATE sesiones SET expires_at = '2020-01-01T00:00:00.000Z'").run();
    expect((await llamar('/me', { headers })).status).toBe(401);
  });

  it('cookie con token desconocido da 401 aunque venga X-Dev-User', async () => {
    const r = await llamar('/me', {
      headers: { ...conCookie('falso'), 'X-Dev-User': 'admin@leche.local' },
    });
    expect(r.status).toBe(401);
  });

  it('usuario desactivado da 401 y sus sesiones se borran', async () => {
    const admin = await sesion();
    const ventas = await sesion('ventas@leche.local');
    const r = await llamar('/usuarios/2', {
      method: 'PATCH',
      json: { activo: false },
      headers: admin.headers,
    });
    expect(r.status).toBe(200);
    expect((await llamar('/me', { headers: ventas.headers })).status).toBe(401);
    expect(await total('SELECT COUNT(*) AS n FROM sesiones WHERE usuario_id = 2')).toBe(0);
    expect(await total('SELECT COUNT(*) AS n FROM sesiones WHERE usuario_id = 1')).toBe(1);
  });

  it('el rol se lee en cada petición', async () => {
    const ventas = await sesion('ventas@leche.local');
    expect((await llamar('/usuarios', { headers: ventas.headers })).status).toBe(403);
    await env.DB.prepare("UPDATE usuarios SET rol = 'admin' WHERE id = 2").run();
    expect((await llamar('/usuarios', { headers: ventas.headers })).status).toBe(200);
  });
});

describe('X-Dev-User', () => {
  it('en desarrollo cambia de usuario (se normaliza a minúsculas)', async () => {
    const r = await llamar('/me', { headers: { 'X-Dev-User': 'Ventas@Leche.Local' } });
    expect(await r.json()).toMatchObject({ rol: 'ventas' });
  });

  it('usuario inactivo o desconocido da 401', async () => {
    for (const email of ['bodega@leche.local', 'nadie@x.pe']) {
      const r = await llamar('/me', { headers: { 'X-Dev-User': email } });
      expect(r.status).toBe(401);
    }
  });

  it('en producción se ignora', async () => {
    const r = await llamar('/me', {
      vars: { ENVIRONMENT: 'production' },
      headers: { 'X-Dev-User': 'admin@leche.local' },
    });
    expect(r.status).toBe(401);
  });
});

describe('dev-login', () => {
  const dev = (email: string, vars?: Record<string, string>) =>
    llamar('/auth/dev-login', { method: 'POST', json: { email }, anonimo: true, vars });

  it('en desarrollo crea sesión sin contraseña', async () => {
    const r = await dev('ventas@leche.local');
    expect(r.status).toBe(200);
    const token = cookieDe(r) ?? '';
    expect(await json(r)).toMatchObject({ user: { rol: 'ventas' } });
    expect((await llamar('/me', { headers: conCookie(token) })).status).toBe(200);
  });

  it('usuario inactivo o inexistente da 401', async () => {
    expect((await dev('bodega@leche.local')).status).toBe(401);
    expect((await dev('nadie@leche.local')).status).toBe(401);
  });

  it('fuera de desarrollo da 404 y no crea sesión', async () => {
    for (const ENVIRONMENT of ['production', 'staging']) {
      const r = await dev('admin@leche.local', { ENVIRONMENT });
      expect(r.status).toBe(404);
    }
    expect(await total('SELECT COUNT(*) AS n FROM sesiones')).toBe(0);
  });
});

describe('cambiar-password', () => {
  const cambiar = (headers: Record<string, string>, json: unknown) =>
    llamar('/auth/cambiar-password', { method: 'POST', json, headers });

  it('exige sesión', async () => {
    const r = await llamar('/auth/cambiar-password', {
      method: 'POST',
      json: { actual: PASSWORD_SEED, nueva: 'nueva-clave-123' },
      anonimo: true,
    });
    expect(r.status).toBe(401);
  });

  it('actual incorrecta da 401 y cuenta el intento', async () => {
    const { headers } = await sesion();
    const r = await cambiar(headers, { actual: 'mala-clave-1', nueva: 'nueva-clave-123' });
    expect(r.status).toBe(401);
    expect(await total('SELECT intentos_fallidos AS n FROM usuarios WHERE id = 1')).toBe(1);
  });

  it('nueva demasiado corta o larga da 400', async () => {
    const { headers } = await sesion();
    expect((await cambiar(headers, { actual: PASSWORD_SEED, nueva: 'corta' })).status).toBe(400);
    expect((await cambiar(headers, { actual: PASSWORD_SEED, nueva: 'x'.repeat(129) })).status).toBe(
      400,
    );
  });

  it('ok: guarda hash nuevo, quita la bandera y borra las demás sesiones (mantiene la actual)', async () => {
    await env.DB.prepare('UPDATE usuarios SET debe_cambiar_password = 1 WHERE id = 1').run();
    const actual = await sesion();
    const otra = await sesion();
    expect(await total('SELECT COUNT(*) AS n FROM sesiones')).toBe(2);

    const r = await cambiar(actual.headers, { actual: PASSWORD_SEED, nueva: 'nueva-clave-123' });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ user: { debeCambiarPassword: false } });
    expect(await total('SELECT debe_cambiar_password AS n FROM usuarios WHERE id = 1')).toBe(0);
    expect(await total('SELECT COUNT(*) AS n FROM sesiones')).toBe(1);
    expect((await llamar('/me', { headers: actual.headers })).status).toBe(200);
    expect((await llamar('/me', { headers: otra.headers })).status).toBe(401);

    expect((await login('admin@leche.local', PASSWORD_SEED)).status).toBe(401);
    expect((await login('admin@leche.local', 'nueva-clave-123')).status).toBe(200);
  });
});

describe('PASSWORD_CHANGE_REQUIRED', () => {
  it('con contraseña temporal solo se permite GET /me y /auth/*', async () => {
    await env.DB.prepare('UPDATE usuarios SET debe_cambiar_password = 1 WHERE id = 1').run();
    const { headers } = await sesion();
    const me = await llamar('/me', { headers });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ debeCambiarPassword: true });

    for (const ruta of ['/productos', '/usuarios', '/pedidos/tablero']) {
      const r = await llamar(ruta, { headers });
      expect(r.status).toBe(403);
      expect((await json(r)).error).toMatchObject({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'Debes cambiar tu contraseña',
      });
    }
    const cambio = await llamar('/auth/cambiar-password', {
      method: 'POST',
      headers,
      json: { actual: PASSWORD_SEED, nueva: 'nueva-clave-123' },
    });
    expect(cambio.status).toBe(200);
    expect((await llamar('/productos', { headers })).status).toBe(200);
  });
});

describe('CSRF', () => {
  it('Origin ajeno en un método que modifica da 403', async () => {
    const r = await llamar('/auth/logout', {
      method: 'POST',
      headers: { Origin: 'https://malo.example' },
    });
    expect(r.status).toBe(403);
    expect((await json(r)).error?.code).toBe('FORBIDDEN');
    const l = await login('admin@leche.local', PASSWORD_SEED, { Origin: 'https://malo.example' });
    expect(l.status).toBe(403);
  });

  it('mismo host, sin Origin o GET con Origin ajeno pasan', async () => {
    expect(
      (await login('admin@leche.local', PASSWORD_SEED, { Origin: 'http://local' })).status,
    ).toBe(200);
    expect((await login('admin@leche.local', PASSWORD_SEED)).status).toBe(200);
    expect((await llamar('/me', { headers: { Origin: 'https://malo.example' } })).status).toBe(200);
  });
});

describe('rutas', () => {
  it('ruta inexistente da 404 NOT_FOUND', async () => {
    const r = await llamar('/nada');
    expect(r.status).toBe(404);
    expect(await json(r)).toMatchObject({ error: { code: 'NOT_FOUND' } });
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
