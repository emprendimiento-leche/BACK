# @leche/back

API del sistema (Cloudflare Worker `leche-api`, Hono + Drizzle + D1). No tiene ruta pública: FRONT llega por Service Binding. Rutas bajo `/api/v1`.

## Uso

- `cp .dev.vars.example .dev.vars` (solo local). Con `ENVIRONMENT=development` se usa `DEV_USER_EMAIL`, o la cabecera `X-Dev-User` para probar otros roles.
- Base local compartida: en `../DB` ejecutar `npm run reset:local`; luego `npm run dev` (puerto 8787).
- `npm test` (Vitest + pool-workers; aplica las migraciones de `../DB/migrations`).
- `npm run build:types` emite `types/app-type.d.ts` (`AppType`) para FRONT.
- Producción: definir `ACCESS_TEAM_DOMAIN` y `ACCESS_AUD` (Cloudflare Access) y `npm run deploy`.

## Estructura

`src/modules/<modulo>/{routes,service,repo}.ts`; `src/contract/` es lo compartido con FRONT (solo zod).
Lectura: todos los roles. Escritura: solo admin, salvo compras e inventario (admin y bodega).

## Fase 2: compras e inventario

Cantidades en **milésimas** (1 L = 1000; `unidad` solo admite múltiplos de 1000). Costos y precios en céntimos por litro o unidad; `importe = round(precio × cantidad / 1000)`. Fechas de negocio `YYYY-MM-DD` en el día de Lima. Un movimiento nunca se edita: la suma de los movimientos de un lote es su `cantidad_actual`. Vencido = `fecha_vencimiento < hoy`; por vencer = entre hoy y hoy + `dias` (3 por defecto).

| Endpoint                    | Roles         | Descripción                                                                                                                                          |
| --------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /compras`              | todos         | Lista (`proveedorId`, `estado`, `desde`, `hasta`, `cursor`, `limit`) con proveedor, nº de items y total                                              |
| `GET /compras/:id`          | todos         | Detalle con items, producto, unidad y lote generado                                                                                                  |
| `POST /compras`             | admin, bodega | Crea compra, items, lotes y movimientos en un solo `db.batch()`; total calculado en el servidor                                                      |
| `POST /compras/:id/anular`  | admin         | `{ motivo }`; 409 `COMPRA_CON_MOVIMIENTOS` si algún lote ya se usó                                                                                   |
| `GET /inventario/stock`     | todos         | Una fila por producto: físico, vencido, comprometido, disponible, stockMinimo, bajoMinimo, valorizado, proximoVencimiento (`?incluirInactivos`)      |
| `GET /inventario/lotes`     | todos         | Lotes con `estado` (vigente, por_vencer, vencido) y `diasParaVencer` (`productoId`, `estado`, `dias`, `conStock`)                                    |
| `POST /inventario/mermas`   | admin, bodega | `{ loteId, cantidad, motivo }`; 409 `STOCK_INSUFICIENTE` con `details.disponible`                                                                    |
| `POST /inventario/ajustes`  | admin, bodega | Negativo (con `loteId`), positivo con lote (409 `AJUSTE_EXCEDE_LOTE` si pasa de la cantidad inicial) o positivo sin lote (crea `AJ{YYYYMMDD}-{SKU}`) |
| `GET /productos/:id/kardex` | todos         | Movimientos del más reciente al más antiguo con `saldo` acumulado; paginación por cursor                                                             |

Errores nuevos: `PRODUCTO_INACTIVO` y `PROVEEDOR_INACTIVO` (422), `COMPRA_CON_MOVIMIENTOS`, `STOCK_INSUFICIENTE` y `AJUSTE_EXCEDE_LOTE` (409).
