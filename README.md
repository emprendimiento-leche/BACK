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
Lectura: todos los roles. Escritura: solo admin.
