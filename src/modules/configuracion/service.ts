import { type ConfiguracionUpdate, DIAS_POR_VENCER } from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import * as repo from './repo.ts';

export async function obtener(db: Db): Promise<Record<string, string>> {
  const filas = await repo.listar(db);
  return Object.fromEntries(filas.map((f) => [f.clave, f.valor]));
}

/** Días de aviso de vencimiento: configuración si es válida, si no la constante. */
export async function diasPorVencer(db: Db): Promise<number> {
  const [f] = await repo.obtener(db, 'dias_por_vencer');
  const n = Number(f?.valor);
  return Number.isInteger(n) && n >= 1 ? n : DIAS_POR_VENCER;
}

export async function actualizar(db: Db, input: ConfiguracionUpdate, actor: AuthUser) {
  const actual = await obtener(db);
  const nuevos = Object.fromEntries(
    Object.entries(input)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  );
  const antes: Record<string, string | null> = {};
  const despues: Record<string, string> = {};
  for (const [k, v] of Object.entries(nuevos)) {
    if (actual[k] === v) continue;
    antes[k] = actual[k] ?? null;
    despues[k] = v;
  }
  // Sin cambios reales no se escribe ni se audita.
  if (Object.keys(despues).length > 0) {
    await repo.guardar(db, despues, { antes, despues }, actor.id);
  }
  return obtener(db);
}
