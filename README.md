# @leche/back

API del sistema (Cloudflare Worker `leche-api`, Hono + Drizzle + D1). No tiene ruta pública: FRONT llega por Service Binding. Rutas bajo `/api/v1`.

## Uso

- `cp .dev.vars.example .dev.vars` (solo local). Con `ENVIRONMENT=development` hay login normal (contraseña de los usuarios del seed: `leche12345`), `POST /auth/dev-login` (selector "Ver como") y la cabecera `X-Dev-User` para probar roles (la usan las pruebas).
- Base local compartida: en `../DB` ejecutar `npm run reset:local`; luego `npm run dev` (puerto 8787).
- `npm test` (Vitest + pool-workers; aplica las migraciones de `../DB/migrations`).
- `npm run build:types` emite `types/app-type.d.ts` (`AppType`) para FRONT.
- Producción: `ENVIRONMENT=production` (por defecto en `wrangler.jsonc`), crear el primer admin con `npm run crear-admin` en `../DB` y `npm run deploy`.

## Autenticación (login propio, PLAN 2.1)

Sin Cloudflare Access. La cookie `leche_sesion` (`HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` salvo en desarrollo, 30 días) guarda un token de 32 bytes; en `sesiones` solo queda su SHA-256. En cada petición se busca la sesión vigente y el usuario activo (rol y `debeCambiarPassword` salen de la BD). Sin sesión: 401 `UNAUTHORIZED` "Inicia sesión".

| Ruta                                      | Sesión | Cuerpo                                                 | Respuesta                                                            |
| ----------------------------------------- | ------ | ------------------------------------------------------ | -------------------------------------------------------------------- |
| `POST /auth/login`                        | no     | `loginSchema` `{ email, password }`                    | `{ user: { id, email, nombre, rol, debeCambiarPassword } }` + cookie |
| `POST /auth/logout`                       | no     |                                                        | 204, borra la sesión y la cookie                                     |
| `POST /auth/dev-login`                    | no     | `devLoginSchema` `{ email }`                           | igual que login; 404 si `ENVIRONMENT` no es `development`            |
| `POST /auth/cambiar-password`             | sí     | `cambiarPasswordSchema` `{ actual, nueva }` (10 a 128) | `{ user }`; borra las demás sesiones                                 |
| `POST /usuarios/:id/restablecer-password` | admin  | `restablecerPasswordSchema` `{ passwordTemporal }`     | usuario; borra sus sesiones                                          |
| `GET /me`                                 | sí     |                                                        | `{ id, email, nombre, rol, debeCambiarPassword }`                    |

- Contraseñas: PBKDF2-SHA256, 10 000 iteraciones (`src/lib/password.ts`; el número va en el hash y se re-hashea al ingresar si sube). Un solo PBKDF2 por petición.
- Errores: `INVALID_CREDENTIALS` (401, siempre "Correo o contraseña incorrectos"), `ACCOUNT_LOCKED` (429; 5 fallos bloquean 15 min), `PASSWORD_CHANGE_REQUIRED` (403; con contraseña temporal solo se permite `GET /me` y `/auth/*`), `UNAUTHORIZED` (401).
- CSRF: en métodos que modifican, si llega `Origin` debe tener el mismo host que la petición (`FORBIDDEN` 403).
- `X-Dev-User` solo se respeta con `ENVIRONMENT=development` y sin cookie.
- El primer admin de producción se crea con `npm run crear-admin` en `../DB` (genera el SQL con el hash).
- Crear usuario exige `passwordTemporal`; el usuario queda con `debeCambiarPassword`. Desactivarlo o restablecer su contraseña borra sus sesiones. La auditoría nunca guarda contraseñas ni hashes.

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

## Fase 5: reportes y consulta de DNI/RUC

### Reportes (`/reportes/*`, calculados en vivo)

Todos reciben `?desde=YYYY-MM-DD&hasta=YYYY-MM-DD` (días de Lima, ambos inclusive, máximo 366 días; si no, 400). Una venta es un pedido `entregado` o `retirado`, fechado por `finalizado_at` en Lima. Costo y margen (costo = Σ `round(cantidad × costo_unitario / 1000)` de `pedido_item_lotes`) solo los recibe admin.

| Endpoint                        | Roles         | Contenido                                                                                                           |
| ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /reportes/resumen`         | admin, ventas | Período y período anterior (ventas, pedidos, ticket, cobrado neto, margen), unidades, por cobrar, abiertos, alertas |
| `GET /reportes/ventas?agrupar=` | admin, ventas | Serie `dia`/`semana` (lunes)/`mes` con ceros, descuentos, envíos y desglose por tipo de entrega                     |
| `GET /reportes/productos`       | admin, ventas | Cantidad, ingreso y % del total por producto                                                                        |
| `GET /reportes/cobros?agrupar=` | admin, ventas | Caja: pagos menos devoluciones no anulados, por método y período                                                    |
| `GET /reportes/pedidos`         | admin, ventas | Pedidos creados por estado y tipo, cancelados y tiempos promedio en horas                                           |
| `GET /reportes/inventario`      | admin, bodega | Mermas, ajustes netos, compras por proveedor y stock valorizado                                                     |

### Consulta de DNI/RUC (`GET /consultas/documento?tipo=DNI|RUC&numero=...`, admin y ventas)

Orden: valida el formato (RUC con dígito verificador módulo 11) → busca cliente/proveedor existente (`existente`) → caché `consultas_documento` (DNI siempre vigente; RUC 30 días) → proveedor externo, cuyo resultado se guarda en la caché. Sin proveedor configurado devuelve `datos: null` y `externoDisponible: false`.

Token gratis de Decolecta:

1. Crear una cuenta en <https://decolecta.com> y copiar el token del panel.
2. Producción: `npx wrangler secret put DOCUMENTO_API_TOKEN`.
3. Local: `DOCUMENTO_API_TOKEN=...` en `.dev.vars` (nunca se versiona).

Con `ENVIRONMENT=development` y `DOCUMENTO_API_MODO=demo` (y sin token) se usan datos ficticios deterministas (fuente `demo`); en producción ese modo se ignora. El token vive solo en este Worker: no se envía al frontend ni se registra en logs.

## Fase 6: administración, seguimiento público y WhatsApp

### Administración (solo admin, salvo `GET /configuracion`)

| Endpoint                          | Roles | Descripción                                                                                   |
| --------------------------------- | ----- | --------------------------------------------------------------------------------------------- |
| `GET /usuarios`                   | admin | Lista de usuarios                                                                             |
| `POST /usuarios`                  | admin | `{ email, nombre, rol, passwordTemporal }`; el correo se guarda en minúsculas; duplicado: 409 |
| `PATCH /usuarios/:id`             | admin | `{ nombre?, rol?, activo? }`                                                                  |
| `GET /configuracion`              | todos | Mapa `clave → valor`                                                                          |
| `PUT /configuracion`              | admin | Solo claves permitidas (otras: 400); `nombre_negocio` obligatorio; upsert en batch            |
| `GET /auditoria?entidad=&cursor=` | admin | Más reciente primero, con `usuarioNombre`; `entidad` = `usuario` o `configuracion`            |

- Reglas de usuarios (422): `NO_PERMITIDO_SOBRE_SI_MISMO` (un admin no se desactiva ni se quita el rol) y `ULTIMO_ADMIN` (siempre queda al menos un admin activo; la condición va dentro del `UPDATE` del batch, así una carrera no deja el sistema sin admins).
- Claves de configuración: `nombre_negocio`, `telefono_negocio` (9 dígitos), `direccion_negocio`, `dias_por_vencer` (1 a 30), `wa_confirmado`, `wa_preparado`, `wa_enviado`, `wa_listo_retiro`, `wa_entregado`, `wa_retirado`, `wa_cobro` (hasta 500 caracteres). `dias_por_vencer` reemplaza a `DIAS_POR_VENCER` en inventario y reportes cuando `dias` no viene en la consulta.
- Cada alta o cambio de usuario y cada cambio real de configuración escribe una fila en `auditoria` dentro del mismo batch; `datos` guarda `{ antes, despues }` solo de lo que cambió.

### Plantillas de WhatsApp (`src/contract/whatsapp.ts`, funciones puras)

`PLANTILLAS_WHATSAPP_DEFAULT`, `plantillaPara(estado)` (pendiente y cancelado: `null`), `renderPlantilla(texto, valores)` (`{cliente}` usa solo el primer nombre; los placeholders sin valor quedan vacíos), `telefonoWhatsApp(telefono)` (celular peruano → `51XXXXXXXXX` o `null`) y `urlWhatsApp(telefono, texto)`.

### Seguimiento público

`GET /api/v1/public/seguimiento/:token`: sin autenticación (el middleware excluye `/api/v1/public/*`, también en desarrollo) y con `Cache-Control: no-store`. Token inválido o inexistente: el mismo 404. Devuelve `{ pedido, tipo, estado, estadoLabel, fechaCompromiso, total, saldo, resumen, eventos: [{ estado, fecha }], negocio: { nombre, telefono } }`; nunca datos del cliente, notas, costos ni pagos.

`GET /pedidos/:id` agrega `enlaceSeguimiento` (`/seguimiento/<token>`) y las tarjetas del tablero y de la lista traen `token`.

### Serie por producto

`GET /reportes/productos/serie?desde&hasta&agrupar=semana|dia|mes` (admin y ventas; por defecto semana): `{ productos: [{ productoId, nombre, unidad }], serie: [{ periodo, desde, hasta, cantidades: { [productoId]: milésimas } }] }`, con todos los períodos del rango (ceros incluidos) y los productos inactivos que vendieron en él.

## Publicación

Flujo: se trabaja en `develop` (solo corre CI) y se publica con merge a `main`; el push a `main` corre el gate y, si pasa, despliega a Cloudflare (workflow `.github/workflows/ci.yml`).

- Al hacer push a `main` despliega el Worker `leche-api` (`wrangler deploy`).
- Secretos del repo: `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`. `REPOS_TOKEN` es opcional (solo si los repos pasan a ser privados).
- Si un cambio cruza repos, se hace merge a `main` en orden DB, BACK, FRONT, esperando a que termine cada despliegue.
- El primer despliegue fue manual.
