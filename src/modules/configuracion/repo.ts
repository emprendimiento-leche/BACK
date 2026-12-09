import { configuracion } from '@leche/db';
import type { Db } from '../../env.ts';

export const listar = (db: Db) => db.select().from(configuracion);
