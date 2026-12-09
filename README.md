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

## Fase 3: clientes y pedidos (despacho y retiro)

| Endpoint                                 | Roles            | Descripción                                                                                                        |
| ---------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| `GET /clientes`                          | todos            | `q` (nombre, teléfono o documento), `activo`, `cursor`; incluye la dirección principal                             |
| `POST /clientes`                         | admin, ventas    | Cliente y `direccion` inicial opcional (principal) en un batch; documento duplicado: 409                           |
| `GET /clientes/:id`                      | todos            | Direcciones activas y `pedidosCount`                                                                               |
| `PATCH /clientes/:id`                    | admin, ventas    | Edita o desactiva                                                                                                  |
| `POST /clientes/:id/direcciones`         | admin, ventas    | La primera dirección activa queda como principal                                                                   |
| `PATCH /clientes/:id/direcciones/:dirId` | admin, ventas    | Edita, `principal: true` (desmarca las demás en un batch) o `activo: false`                                        |
| `GET /pedidos`                           | todos            | `estado` (lista con comas), `tipo`, `clienteId`, `desde`, `hasta`, `q` (número o cliente), `cursor`; con `resumen` |
| `GET /pedidos/tablero`                   | todos            | Una consulta: no finales + finalizados/cancelados hoy (Lima), con `siguientes` según el rol                        |
| `GET /pedidos/:id`                       | todos            | Cabecera, cliente, items (con lotes asignados tras la entrega), eventos y `siguientes`                             |
| `POST /pedidos`                          | admin, ventas    | Precio, nombre y unidad se copian del producto; pedido, items y evento inicial en un batch                         |
| `PATCH /pedidos/:id`                     | admin, ventas    | Solo en `pendiente` (409 si no); reemplaza los items y recalcula, con compuerta                                    |
| `POST /pedidos/:id/estado`               | según transición | `{ estado, nota? }`. 422 `TRANSICION_INVALIDA`, 403 sin permiso, 400 si falta la nota (`enviado → preparado`)      |

- **Permisos de estado** (`puedeCambiarEstado` en `src/contract`): admin y ventas, todas las válidas; bodega, solo hacia `preparado`, `enviado` y `listo_retiro`.
- **Stock:** `comprometido` = items de pedidos confirmado, preparado, enviado o listo_retiro; `disponible` = físico no vencido − comprometido. Confirmar valida por producto y responde 409 `STOCK_INSUFICIENTE` con `details: [{ productoId, nombre, solicitado, disponible }]`.
- **Entrega/retiro:** asignación FEFO (`src/modules/pedidos/fefo.ts`) sobre lotes no vencidos. Un único `db.batch()` con compuerta (`estado = :desde`, `updated_at` propio) cambia el estado, crea el evento, descuenta lotes, registra `salida_venta` y llena `pedido_item_lotes`; una carrera da 409 sin datos parciales.
- `mostrador` y los pagos llegan en la fase 4: `estado_pago` queda `pendiente` y `total_pagado` en 0.

Errores nuevos: `CLIENTE_INACTIVO` (422), `TRANSICION_INVALIDA` (422).

## Fase 4: pagos, venta de mostrador y cobranzas

Montos en céntimos (PEN). `total_pagado` = Σ pagos − Σ devoluciones no anulados; `estado_pago` se deriva con `estadoPago(total, pagado)` (contract), coherente con los CHECK de `pedidos`. Cada operación es un único `db.batch()` condicionado al `total_pagado` leído: una carrera da 409.

| Endpoint                  | Roles         | Descripción                                                                                                                                                                                   |
| ------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /pedidos/:id/pagos` | admin, ventas | `{ tipo: pago\|devolucion, metodo, monto, referencia? }`. 422 `PAGO_EXCEDE_SALDO`, `PEDIDO_CANCELADO`, `DEVOLUCION_EXCEDE_PAGADO`; devuelve el pedido                                         |
| `POST /pagos/:id/anular`  | admin         | `{ motivo }` (5+ caracteres); recalcula; 409 si el pagado resultante no cabe en el total actual                                                                                               |
| `POST /pedidos/mostrador` | admin, ventas | `{ clienteId?, items, descuento?, notas?, pagos? }`: pedido `entregado` + FEFO + pagos en un batch; valida contra el disponible (409 `STOCK_INSUFICIENTE`); sin cliente 422 `PAGO_INCOMPLETO` |
| `GET /cobranzas`          | todos         | Clientes con saldo (pedidos no cancelados), por saldo descendente: `pedidosCount`, `saldoTotal`, `masAntiguoAt` y `pedidos[]`                                                                 |

- `GET /pedidos/:id` agrega `pagos`, `saldo` y, solo para admin con lotes asignados, `costo` y `margen` (subtotal − descuento − costo; sin envío).
- `GET /pedidos` y `GET /pedidos/tablero` incluyen `estadoPago`, `totalPagado` y `saldo`; el tablero excluye `mostrador`; la lista acepta `tipo=mostrador` y `estadoPago=pendiente,parcial`.
- `GET /clientes` y `GET /clientes/:id` incluyen `saldo`.
- Cancelar con pagos: 409 `PEDIDO_CON_PAGOS`. Editar un pendiente bajo lo pagado: 409 `TOTAL_MENOR_QUE_PAGADO`.
- Cada elemento de `details` en `STOCK_INSUFICIENTE` incluye `unidad`.
