import { env } from 'cloudflare:test';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../src/env.ts';
import { createDb } from '../src/lib/db.ts';
import { onError } from '../src/lib/errors.ts';
import {
  aTitulo,
  type DatosExternos,
  nombreReniec,
  type ProveedorDocumentos,
  proveedorDecolecta,
} from '../src/modules/consultas/proveedor.ts';
import { consultasRoutes } from '../src/modules/consultas/routes.ts';
import { llamar, sembrar } from './helpers.ts';

const RUC = '20100070970';
const TOKEN = 'tok-secreto-xyz-123';
const como = (email: string) => ({ 'X-Dev-User': email });
const json = async <T>(r: Response) => (await r.json()) as T;

type Resp = {
  datos: { nombre: string; distrito?: string } | null;
  fuente: string | null;
  existente: { tipo: string; id: number; nombre: string; activo: boolean } | null;
  externoDisponible: boolean;
};

/** Proveedor falso que cuenta llamadas. */
function falso(res: DatosExternos | null | Error) {
  const consultar = vi.fn(async () => {
    if (res instanceof Error) throw res;
    return res;
  });
  return { proveedor: { consultar } satisfies ProveedorDocumentos, consultar };
}

/** App mínima con proveedor inyectado (el resto del stack, igual que producción). */
function appCon(proveedor: ProveedorDocumentos | null, email = 'admin@leche.local') {
  const app = new Hono<AppEnv>()
    .onError(onError)
    .use(async (c, next) => {
      c.set('db', createDb(c.env.DB));
      c.set('user', {
        id: 1,
        email,
        nombre: 'T',
        rol: email.startsWith('admin') ? 'admin' : 'ventas',
        debeCambiarPassword: false,
      });
      if (proveedor) c.set('proveedorDocumentos', proveedor);
      await next();
    })
    .route('/c', consultasRoutes);
  return (qs: string) =>
    app.request(
      `/c/documento?${qs}`,
      {},
      { ...env, ENVIRONMENT: 'production', DOCUMENTO_API_MODO: 'demo' },
    );
}

beforeEach(async () => {
  await sembrar();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM consultas_documento'),
    env.DB.prepare(
      "INSERT INTO clientes (nombre, documento_tipo, documento, activo) VALUES ('Rosa Quispe','DNI','12345678',1)",
    ),
    env.DB.prepare(
      "INSERT INTO proveedores (documento, nombre, activo) VALUES ('20100070970','Lácteos SAC',0)",
    ),
  ]);
});

describe('GET /consultas/documento: validación y permisos', () => {
  it.each([
    'tipo=DNI&numero=1234567',
    'tipo=DNI&numero=1234567a',
    'tipo=RUC&numero=20100070971',
    'tipo=RUC&numero=30100070970',
    'tipo=CE&numero=12345678',
    'numero=12345678',
  ])('400 con %s', async (qs) => {
    expect((await llamar(`/consultas/documento?${qs}`)).status).toBe(400);
  });

  it('bodega recibe 403', async () => {
    const r = await llamar('/consultas/documento?tipo=DNI&numero=12345678', {
      headers: como('almacen@leche.local'),
    });
    expect(r.status).toBe(403);
  });

  it('ventas puede consultar', async () => {
    const r = await llamar('/consultas/documento?tipo=DNI&numero=12345678', {
      headers: como('ventas@leche.local'),
    });
    expect(r.status).toBe(200);
  });
});

describe('orden sistema -> caché -> proveedor', () => {
  it('devuelve el existente y no corta la búsqueda externa', async () => {
    const { proveedor, consultar } = falso({ nombre: 'Rosa Quispe Huamán', fuente: 'reniec' });
    const r = await appCon(proveedor)('tipo=DNI&numero=12345678');
    const b = await json<Resp>(r);
    expect(b.existente).toMatchObject({ tipo: 'cliente', nombre: 'Rosa Quispe', activo: true });
    expect(b.datos?.nombre).toBe('Rosa Quispe Huamán');
    expect(b.fuente).toBe('reniec');
    expect(consultar).toHaveBeenCalledTimes(1);
  });

  it('un RUC de proveedor se reporta como proveedor', async () => {
    const { proveedor } = falso({ nombre: 'LACTEOS SAC', fuente: 'sunat' });
    const b = await json<Resp>(await appCon(proveedor)(`tipo=RUC&numero=${RUC}`));
    expect(b.existente).toMatchObject({ tipo: 'proveedor', activo: false });
  });

  it('la segunda consulta sale de la caché (DNI siempre vigente)', async () => {
    const { proveedor, consultar } = falso({ nombre: 'Ana Díaz', fuente: 'reniec' });
    const consulta = appCon(proveedor);
    await consulta('tipo=DNI&numero=87654321');
    await env.DB.prepare(
      "UPDATE consultas_documento SET consultado_at = '2020-01-01T00:00:00.000Z'",
    ).run();
    const b = await json<Resp>(await consulta('tipo=DNI&numero=87654321'));
    expect(b.fuente).toBe('cache');
    expect(b.datos?.nombre).toBe('Ana Díaz');
    expect(consultar).toHaveBeenCalledTimes(1);
  });

  it('un RUC con caché de menos de 30 días no se vuelve a consultar', async () => {
    const { proveedor, consultar } = falso({ nombre: 'ACME SAC', fuente: 'sunat' });
    const consulta = appCon(proveedor);
    await consulta(`tipo=RUC&numero=${RUC}`);
    const hace29 = new Date(Date.now() - 29 * 86_400_000).toISOString();
    await env.DB.prepare('UPDATE consultas_documento SET consultado_at = ?').bind(hace29).run();
    expect((await json<Resp>(await consulta(`tipo=RUC&numero=${RUC}`))).fuente).toBe('cache');
    expect(consultar).toHaveBeenCalledTimes(1);
  });

  it('un RUC con caché de 31 días se vuelve a consultar y se actualiza', async () => {
    const { proveedor, consultar } = falso({ nombre: 'ACME NUEVO SAC', fuente: 'sunat' });
    const consulta = appCon(proveedor);
    await env.DB.prepare(
      "INSERT INTO consultas_documento (tipo, numero, nombre, fuente, consultado_at) VALUES ('RUC', ?, 'ACME VIEJO', 'sunat', ?)",
    )
      .bind(RUC, new Date(Date.now() - 31 * 86_400_000).toISOString())
      .run();
    const b = await json<Resp>(await consulta(`tipo=RUC&numero=${RUC}`));
    expect(b.fuente).toBe('sunat');
    expect(b.datos?.nombre).toBe('ACME NUEVO SAC');
    expect(consultar).toHaveBeenCalledTimes(1);
    const fila = await env.DB.prepare('SELECT nombre FROM consultas_documento').first<{
      nombre: string;
    }>();
    expect(fila?.nombre).toBe('ACME NUEVO SAC');
  });
});

describe('errores del proveedor', () => {
  it('timeout o red -> 502 CONSULTA_NO_DISPONIBLE', async () => {
    const fetcher = vi.fn(async () => {
      throw new DOMException('timeout', 'TimeoutError');
    }) as unknown as typeof fetch;
    const r = await appCon(proveedorDecolecta(TOKEN, fetcher))('tipo=DNI&numero=11111111');
    expect(r.status).toBe(502);
    expect((await json<{ error: { code: string } }>(r)).error.code).toBe('CONSULTA_NO_DISPONIBLE');
  });

  it.each([404, 422])('proveedor %i -> 404 DOCUMENTO_NO_ENCONTRADO', async (status) => {
    const fetcher = (async () => new Response('{}', { status })) as typeof fetch;
    const r = await appCon(proveedorDecolecta(TOKEN, fetcher))('tipo=DNI&numero=11111111');
    expect(r.status).toBe(404);
    expect((await json<{ error: { code: string } }>(r)).error.code).toBe('DOCUMENTO_NO_ENCONTRADO');
  });

  it('proveedor 500 -> 502', async () => {
    const fetcher = (async () => new Response('x', { status: 500 })) as typeof fetch;
    expect(
      (await appCon(proveedorDecolecta(TOKEN, fetcher))('tipo=DNI&numero=11111111')).status,
    ).toBe(502);
  });

  it('no encontrado pero existente en el sistema: 200 con datos null', async () => {
    const { proveedor } = falso(null);
    const r = await appCon(proveedor)('tipo=DNI&numero=12345678');
    expect(r.status).toBe(200);
    const b = await json<Resp>(r);
    expect(b.datos).toBeNull();
    expect(b.existente?.tipo).toBe('cliente');
  });
});

describe('adaptador Decolecta', () => {
  const llamadas: { url: string; auth: string | null; signal: boolean }[] = [];
  const respuesta = (cuerpo: unknown) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      llamadas.push({
        url: String(url),
        auth: new Headers(init?.headers).get('authorization'),
        signal: init?.signal instanceof AbortSignal,
      });
      return Response.json(cuerpo);
    }) as typeof fetch;

  beforeEach(() => {
    llamadas.length = 0;
  });

  it('RUC: URL, Bearer, timeout y razón social intacta', async () => {
    const p = proveedorDecolecta(
      TOKEN,
      respuesta({
        razon_social: 'SUPERMERCADOS PERUANOS SOCIEDAD ANONIMA',
        numero_documento: RUC,
        estado: 'ACTIVO',
        condicion: 'HABIDO',
        direccion: 'AV. X 123',
        distrito: 'LIMA',
        provincia: 'LIMA',
        departamento: 'LIMA',
        extra: 1,
      }),
    );
    const d = await p.consultar('RUC', RUC);
    expect(d).toMatchObject({
      nombre: 'SUPERMERCADOS PERUANOS SOCIEDAD ANONIMA',
      fuente: 'sunat',
      condicion: 'HABIDO',
    });
    expect(llamadas[0]).toEqual({
      url: `https://api.decolecta.com/v1/sunat/ruc?numero=${RUC}`,
      auth: `Bearer ${TOKEN}`,
      signal: true,
    });
  });

  it.each([
    [{ full_name: 'PEREZ QUISPE MARIA' }, 'Perez Quispe Maria'],
    [
      { first_name: 'MARÍA', first_last_name: 'PÉREZ', second_last_name: 'QUISPE' },
      'María Pérez Quispe',
    ],
    [
      { nombres: 'MARÍA', apellidoPaterno: 'PÉREZ', apellidoMaterno: 'DE LA CRUZ' },
      'María Pérez de la Cruz',
    ],
    [{ nombre_completo: 'JOSÉ LUIS SOTO' }, 'José Luis Soto'],
  ])('DNI: forma %j', async (cuerpo, esperado) => {
    const d = await proveedorDecolecta(TOKEN, respuesta(cuerpo)).consultar('DNI', '12345678');
    expect(d).toEqual({ nombre: esperado, fuente: 'reniec' });
    expect(llamadas[0]?.url).toBe('https://api.decolecta.com/v1/reniec/dni?numero=12345678');
  });

  it('DNI con forma desconocida: 502 y el log solo trae claves', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = proveedorDecolecta(TOKEN, respuesta({ foo: 'JUAN SECRETO PEREZ', bar: 1 }));
    await expect(p.consultar('DNI', '12345678')).rejects.toMatchObject({ status: 502 });
    const texto = JSON.stringify(log.mock.calls);
    expect(texto).toContain('foo,bar');
    expect(texto).not.toContain('SECRETO');
    expect(texto).not.toContain(TOKEN);
    log.mockRestore();
  });

  it('aTitulo conserva partículas', () => {
    expect(aTitulo('  MARÍA   DE LOS ÁNGELES  ')).toBe('María de los Ángeles');
  });
});

describe('nombreReniec', () => {
  it('ordena nombres y apellidos en Title Case con partículas en minúscula', () => {
    expect(nombreReniec('JUAN CARLOS', 'PEREZ', 'QUISPE')).toBe('Juan Carlos Perez Quispe');
    expect(nombreReniec('MARIA', 'DE LA CRUZ', null)).toBe('Maria de la Cruz');
    expect(nombreReniec('DE', 'LA ROSA')).toBe('De la Rosa');
  });
});

describe('demo, sin token y secreto', () => {
  it('demo funciona solo en development y es determinista', async () => {
    const a = await json<Resp>(
      await llamar('/consultas/documento?tipo=DNI&numero=12345678', {
        vars: { DOCUMENTO_API_MODO: 'demo' },
      }),
    );
    expect(a.fuente).toBe('demo');
    expect(a.externoDisponible).toBe(true);
    await env.DB.prepare('DELETE FROM consultas_documento').run();
    const b = await json<Resp>(
      await llamar('/consultas/documento?tipo=DNI&numero=12345678', {
        vars: { DOCUMENTO_API_MODO: 'demo' },
      }),
    );
    expect(b.datos).toEqual(a.datos);
  });

  it('demo no se cachea: dos consultas seguidas devuelven fuente demo', async () => {
    const pedir = async () =>
      json<Resp>(
        await llamar('/consultas/documento?tipo=DNI&numero=12345678', {
          vars: { DOCUMENTO_API_MODO: 'demo' },
        }),
      );
    expect((await pedir()).fuente).toBe('demo');
    expect((await pedir()).fuente).toBe('demo');
  });

  it('demo de RUC trae dirección en Cajamarca', async () => {
    const b = await json<Resp & { datos: { departamento: string; provincia: string } }>(
      await llamar(`/consultas/documento?tipo=RUC&numero=${RUC}`, {
        vars: { DOCUMENTO_API_MODO: 'demo' },
      }),
    );
    expect(b.datos).toMatchObject({ departamento: 'Cajamarca', provincia: 'Cajamarca' });
  });

  it('demo en production se ignora', async () => {
    const r = await appCon(null)('tipo=DNI&numero=87654321');
    const b = await json<Resp>(r);
    expect(b).toMatchObject({ datos: null, fuente: null, externoDisponible: false });
  });

  it('sin token ni demo: externoDisponible false y existente igual se devuelve', async () => {
    const r = await llamar('/consultas/documento?tipo=DNI&numero=12345678');
    expect(r.status).toBe(200);
    const b = await json<Resp>(r);
    expect(b).toMatchObject({ datos: null, fuente: null, externoDisponible: false });
    expect(b.existente?.nombre).toBe('Rosa Quispe');
  });

  it('modo demo distinto de "demo" no activa el demo', async () => {
    const b = await json<Resp>(
      await llamar('/consultas/documento?tipo=DNI&numero=87654321', {
        vars: { DOCUMENTO_API_MODO: 'otro' },
      }),
    );
    expect(b.externoDisponible).toBe(false);
  });

  it('el token no aparece en ninguna respuesta (éxito ni error)', async () => {
    const ok = (async () => Response.json({ full_name: 'ANA DIAZ' })) as typeof fetch;
    const caido = (async () => new Response(`eco ${TOKEN}`, { status: 500 })) as typeof fetch;
    const r1 = await appCon(proveedorDecolecta(TOKEN, ok))('tipo=DNI&numero=22222222');
    const r2 = await appCon(proveedorDecolecta(TOKEN, caido))('tipo=DNI&numero=33333333');
    const r3 = await llamar('/consultas/documento?tipo=DNI&numero=44444444', {
      vars: { DOCUMENTO_API_TOKEN: TOKEN },
    });
    for (const r of [r1, r2, r3]) expect(await r.text()).not.toContain(TOKEN);
  });
});
