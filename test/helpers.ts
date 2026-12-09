import { env } from 'cloudflare:test';
import { app } from '../src/app.ts';

const BASE = 'http://local/api/v1';
type Entorno = Record<string, string>;

/** Vacía las tablas y carga datos mínimos (se llama en beforeEach). */
export async function sembrar() {
  const db = env.DB;
  await db.batch([
    ...[
      'producto_precios',
      'productos',
      'categorias',
      'proveedores',
      'configuracion',
      'usuarios',
    ].map((t) => db.prepare(`DELETE FROM ${t}`)),
    db.prepare(
      "DELETE FROM sqlite_sequence WHERE name IN ('producto_precios','productos','categorias','proveedores','usuarios')",
    ),
    db.prepare(
      "INSERT INTO usuarios (email, nombre, rol, activo) VALUES ('admin@leche.local','Admin','admin',1),('ventas@leche.local','Ventas','ventas',1),('bodega@leche.local','Bodega','bodega',0)",
    ),
    db.prepare("INSERT INTO configuracion (clave, valor) VALUES ('moneda','PEN')"),
    db.prepare("INSERT INTO categorias (nombre) VALUES ('Quesos'),('Yogures')"),
    db.prepare(
      "INSERT INTO productos (sku, codigo_barras, nombre, categoria_id, unidad, precio_venta) VALUES ('QSO-1','7750001','Queso fresco',1,'kg',2500),('QSO-2',NULL,'Queso andino',1,'kg',3000),('YOG-1','7750003','Yogurt fresa',2,'litro',800)",
    ),
  ]);
}

export function llamar(
  path: string,
  init: { method?: string; json?: unknown; headers?: Record<string, string>; vars?: Entorno } = {},
) {
  const headers = new Headers(init.headers);
  const body = init.json === undefined ? undefined : JSON.stringify(init.json);
  if (body) headers.set('content-type', 'application/json');
  const bindings = {
    DB: env.DB,
    ENVIRONMENT: 'development',
    ACCESS_TEAM_DOMAIN: '',
    ACCESS_AUD: '',
    DEV_USER_EMAIL: 'admin@leche.local',
    ...init.vars,
  };
  return app.request(`${BASE}${path}`, { method: init.method ?? 'GET', headers, body }, bindings);
}
