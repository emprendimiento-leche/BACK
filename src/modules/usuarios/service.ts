import type { RestablecerPassword, UsuarioCreate, UsuarioUpdate } from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { hashPassword } from '../../lib/password.ts';
import * as repo from './repo.ts';

export const listar = (db: Db) => repo.listar(db);

async function obtener(db: Db, id: number) {
  const [u] = await repo.obtener(db, id);
  if (!u) throw notFound('Usuario');
  return u;
}

export async function crear(db: Db, input: UsuarioCreate, actor: AuthUser) {
  const { passwordTemporal, ...datos } = input;
  const passwordHash = await hashPassword(passwordTemporal);
  const [alta] = await repo.crear(db, { ...datos, passwordHash }, actor.id);
  const id = alta[0]?.id;
  if (id === undefined) throw new AppError('INTERNAL_ERROR', 'No se pudo crear el usuario', 500);
  return obtener(db, id);
}

export async function actualizar(db: Db, id: number, input: UsuarioUpdate, actor: AuthUser) {
  const actual = await obtener(db, id);
  const cambios: repo.Cambios = {};
  if (input.nombre !== undefined && input.nombre !== actual.nombre) cambios.nombre = input.nombre;
  if (input.rol !== undefined && input.rol !== actual.rol) cambios.rol = input.rol;
  if (input.activo !== undefined && input.activo !== actual.activo) cambios.activo = input.activo;
  if (Object.keys(cambios).length === 0) return actual;

  const rol = cambios.rol ?? actual.rol;
  const activo = cambios.activo ?? actual.activo;
  const pierdeAdmin = actual.rol === 'admin' && actual.activo && !(rol === 'admin' && activo);
  if (actor.id === id && pierdeAdmin) {
    throw new AppError(
      'NO_PERMITIDO_SOBRE_SI_MISMO',
      'No puedes desactivarte ni quitarte el rol de administrador',
      422,
    );
  }

  const antes = Object.fromEntries(
    Object.keys(cambios).map((k) => [k, actual[k as keyof typeof cambios]]),
  );
  const accion =
    cambios.activo === undefined ? 'actualizar' : cambios.activo ? 'activar' : 'desactivar';
  const [gate] = await repo.actualizar(
    db,
    id,
    cambios,
    { accion, datos: { antes, despues: cambios }, exigeOtroAdmin: pierdeAdmin },
    actor.id,
  );
  if (gate.length === 0) {
    throw new AppError('ULTIMO_ADMIN', 'Debe quedar al menos un administrador activo', 422);
  }
  return obtener(db, id);
}

export async function restablecerPassword(
  db: Db,
  id: number,
  input: RestablecerPassword,
  actor: AuthUser,
) {
  await obtener(db, id);
  const [gate] = await repo.restablecerPassword(
    db,
    id,
    await hashPassword(input.passwordTemporal),
    actor.id,
  );
  if (gate.length === 0) throw notFound('Usuario');
  return obtener(db, id);
}
