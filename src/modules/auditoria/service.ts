import type { AuditoriaQuery } from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { paginar } from '../../lib/page.ts';
import * as repo from './repo.ts';

export async function listar(db: Db, q: AuditoriaQuery) {
  const pagina = paginar(await repo.listar(db, q), q.limit);
  return {
    ...pagina,
    items: pagina.items.map((f) => ({
      ...f,
      datos: f.datos ? (JSON.parse(f.datos) as unknown) : null,
    })),
  };
}
