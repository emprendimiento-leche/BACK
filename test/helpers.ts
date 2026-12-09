import { env } from 'cloudflare:test';
import { app } from '../src/app.ts';
import { hoyLima, sumarDias } from '../src/contract/index.ts';

const BASE = 'http://local/api/v1';
/** Hash PBKDF2 de `leche12345` (vector de referencia de DB/scripts/hash-password.mjs). */
export const HASH_LECHE12345 =
  'pbkdf2-sha256$10000$MDEyMzQ1Njc4OWFiY2RlZg==$zPe7Wxyg/lp/fF6A7inMqeyxX/X70KyNLjSqGPqsV3k=';
export const PASSWORD_SEED = 'leche12345';
type Entorno = Record<string, string>;

/** Vacía las tablas y carga datos mínimos (se llama en beforeEach). */
export async function sembrar() {
  const db = env.DB;
  await db.batch([
    ...[
      'auditoria',
      'pagos',
      'pedido_item_lotes',
      'pedido_items',
      'pedido_eventos',
      'pedidos',
      'cliente_direcciones',
      'clientes',
      'movimientos_inventario',
      'lotes',
      'compra_items',
      'compras',
      'producto_precios',
      'productos',
      'categorias',
      'proveedores',
      'configuracion',
      'sesiones',
      'usuarios',
    ].map((t) => db.prepare(`DELETE FROM ${t}`)),
    db.prepare(
      "DELETE FROM sqlite_sequence WHERE name IN ('pagos','pedido_item_lotes','pedido_items','pedido_eventos','pedidos','cliente_direcciones','clientes','movimientos_inventario','lotes','compra_items','compras','producto_precios','productos','categorias','proveedores','usuarios','auditoria','sesiones')",
    ),
    db
      .prepare(
        "INSERT INTO usuarios (email, nombre, rol, activo, password_hash) VALUES ('admin@leche.local','Admin','admin',1,?1),('ventas@leche.local','Ventas','ventas',1,?1),('bodega@leche.local','Bodega','bodega',0,?1),('almacen@leche.local','Almacén','bodega',1,?1)",
      )
      .bind(HASH_LECHE12345),
    db.prepare("INSERT INTO configuracion (clave, valor) VALUES ('moneda','PEN')"),
    db.prepare("INSERT INTO categorias (nombre) VALUES ('Quesos'),('Yogures')"),
    db.prepare(
      "INSERT INTO productos (sku, codigo_barras, nombre, categoria_id, unidad, precio_venta) VALUES ('QSO-1','7750001','Queso fresco',1,'unidad',2500),('QSO-2',NULL,'Queso andino',1,'unidad',3000),('YOG-1','7750003','Yogurt fresa',2,'litro',800)",
    ),
  ]);
}

export function llamar(
  path: string,
  init: {
    method?: string;
    json?: unknown;
    headers?: Record<string, string>;
    vars?: Entorno;
    /** Sin identidad alguna: no agrega el X-Dev-User de admin por defecto. */
    anonimo?: boolean;
  } = {},
) {
  const headers = new Headers(init.headers);
  const body = init.json === undefined ? undefined : JSON.stringify(init.json);
  if (body) headers.set('content-type', 'application/json');
  // Por defecto actúa como admin; con cookie de sesión o `anonimo` no se agrega.
  if (!init.anonimo && !headers.has('X-Dev-User') && !headers.has('Cookie')) {
    headers.set('X-Dev-User', 'admin@leche.local');
  }
  const bindings = {
    DB: env.DB,
    ENVIRONMENT: 'development',
    ...init.vars,
  };
  return app.request(`${BASE}${path}`, { method: init.method ?? 'GET', headers, body }, bindings);
}

/** Lote con su movimiento de entrada (mantiene el invariante suma de movimientos = cantidad). */
export async function lote(
  productoId: number,
  codigo: string,
  venc: string | null,
  cantidad: number,
  costo: number,
) {
  const r = await env.DB.prepare(
    'INSERT INTO lotes (producto_id, codigo_lote, fecha_vencimiento, cantidad_inicial, cantidad_actual, costo_unitario) VALUES (?,?,?,?,?,?)',
  )
    .bind(productoId, codigo, venc, cantidad, cantidad, costo)
    .run();
  await env.DB.prepare(
    "INSERT INTO movimientos_inventario (producto_id, lote_id, tipo, cantidad, costo_unitario, referencia_tipo, usuario_id) VALUES (?,?, 'ajuste', ?, ?, 'manual', 1)",
  )
    .bind(productoId, r.meta.last_row_id, cantidad, costo)
    .run();
}

/**
 * Yogurt (producto 3, litro, mínimo 25 L): lote vencido 10 L, por vencer 15 L, vigente 5 L.
 * Físico no vencido = 20 L (bajo el mínimo). Queso fresco (1) y andino (2) sin lotes.
 */
export async function sembrarLotes() {
  const hoy = hoyLima();
  await env.DB.prepare('UPDATE productos SET stock_minimo = 25000 WHERE id = 3').run();
  await lote(3, 'Y-VENCIDO', sumarDias(hoy, -1), 10000, 100);
  await lote(3, 'Y-POR-VENCER', sumarDias(hoy, 2), 15000, 200);
  await lote(3, 'Y-VIGENTE', sumarDias(hoy, 30), 5000, 300);
}

/** Suma de movimientos por lote debe igualar cantidad_actual. Devuelve los lotes que no cuadran. */
export async function lotesDescuadrados() {
  const r = await env.DB.prepare(
    `SELECT l.id, l.cantidad_actual AS actual, COALESCE(SUM(m.cantidad), 0) AS suma
     FROM lotes l LEFT JOIN movimientos_inventario m ON m.lote_id = l.id
     GROUP BY l.id HAVING actual <> suma`,
  ).all();
  return r.results;
}
