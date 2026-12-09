import { Hono } from 'hono';
import type { AppEnv } from './env.ts';
import { dbMiddleware } from './lib/db.ts';
import { AppError, onError } from './lib/errors.ts';
import { auth } from './middleware/auth.ts';
import { csrf } from './middleware/csrf.ts';
import { auditoriaRoutes } from './modules/auditoria/routes.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { categoriasRoutes } from './modules/categorias/routes.ts';
import { clientesRoutes } from './modules/clientes/routes.ts';
import { comprasRoutes } from './modules/compras/routes.ts';
import { configuracionRoutes } from './modules/configuracion/routes.ts';
import { consultasRoutes } from './modules/consultas/routes.ts';
import { inventarioRoutes } from './modules/inventario/routes.ts';
import { meRoutes } from './modules/me/routes.ts';
import { pagosRoutes } from './modules/pagos/routes.ts';
import { pedidosRoutes } from './modules/pedidos/routes.ts';
import { productosRoutes } from './modules/productos/routes.ts';
import { proveedoresRoutes } from './modules/proveedores/routes.ts';
import { reportesRoutes } from './modules/reportes/routes.ts';
import { seguimientoRoutes } from './modules/seguimiento/routes.ts';
import { usuariosRoutes } from './modules/usuarios/routes.ts';

// Rutas encadenadas: necesario para que `hc<AppType>` infiera el tipado RPC.
const routes = new Hono<AppEnv>()
  .basePath('/api/v1')
  .onError(onError)
  .notFound(() => {
    throw new AppError('NOT_FOUND', 'Ruta no encontrada', 404);
  })
  .use(csrf)
  .use(dbMiddleware)
  .use(auth)
  .route('/auth', authRoutes)
  .route('/me', meRoutes)
  .route('/configuracion', configuracionRoutes)
  .route('/categorias', categoriasRoutes)
  .route('/productos', productosRoutes)
  .route('/proveedores', proveedoresRoutes)
  .route('/compras', comprasRoutes)
  .route('/inventario', inventarioRoutes)
  .route('/clientes', clientesRoutes)
  .route('/pedidos', pedidosRoutes)
  .route('/consultas', consultasRoutes)
  .route('/reportes', reportesRoutes)
  .route('/usuarios', usuariosRoutes)
  .route('/auditoria', auditoriaRoutes)
  .route('/public', seguimientoRoutes)
  .route('/', pagosRoutes);

export const app = routes;
export type AppType = typeof routes;
