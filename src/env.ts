import type * as schema from '@leche/db';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { Rol } from './contract/index.ts';
import type { ProveedorDocumentos } from './modules/consultas/proveedor.ts';

export type Db = DrizzleD1Database<typeof schema>;

export type AuthUser = {
  id: number;
  email: string;
  nombre: string;
  rol: Rol;
  debeCambiarPassword: boolean;
};

export type AppEnv = {
  Bindings: {
    DB: D1Database;
    ENVIRONMENT: string;
    /** Secreto (wrangler secret put). Nunca se expone en respuestas ni logs. */
    DOCUMENTO_API_TOKEN?: string;
    /** 'demo' solo se respeta con ENVIRONMENT=development. */
    DOCUMENTO_API_MODO?: string;
  };
  // `proveedorDocumentos` solo lo fijan las pruebas para evitar la red.
  // `sesionId` es null cuando el usuario entró con X-Dev-User (solo desarrollo, sin cookie).
  Variables: {
    user: AuthUser;
    sesionId: number | null;
    db: Db;
    proveedorDocumentos?: ProveedorDocumentos;
  };
};
