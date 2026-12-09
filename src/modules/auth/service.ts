import type { Usuario } from '@leche/db';
import type { BatchItem } from 'drizzle-orm/batch';
import type { CambiarPasswordInput, LoginInput } from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import { AppError } from '../../lib/errors.ts';
import { hashPassword, verifyPassword } from '../../lib/password.ts';
import { generarToken, sha256Hex, venceEn } from '../../lib/session.ts';
import * as repo from './repo.ts';

const MINUTOS_BLOQUEO = 15;

// Hash válido que nunca coincide: si el correo no existe se calcula igual un PBKDF2
// para que la respuesta no tarde distinto.
const HASH_FICTICIO = `pbkdf2-sha256$10000$${'A'.repeat(22)}==$${'A'.repeat(43)}=`;

const credencialesInvalidas = (mensaje = 'Correo o contraseña incorrectos') =>
  new AppError('INVALID_CREDENTIALS', mensaje, 401);

export type UsuarioSesion = Pick<AuthUser, 'id' | 'email' | 'nombre' | 'rol'> & {
  debeCambiarPassword: boolean;
};

const aUsuarioSesion = (u: Usuario): UsuarioSesion => ({
  id: u.id,
  email: u.email,
  nombre: u.nombre,
  rol: u.rol,
  debeCambiarPassword: u.debeCambiarPassword,
});

/**
 * Verifica la contraseña con bloqueo por intentos. Con usuario inexistente, inactivo o sin hash
 * responde igual que con contraseña mala. Devuelve el usuario y si conviene re-hashear.
 */
async function exigirPassword(db: Db, u: Usuario | undefined, password: string, mensaje?: string) {
  const ahora = new Date();
  if (u?.bloqueadoHasta && u.bloqueadoHasta > ahora.toISOString()) {
    throw new AppError(
      'ACCOUNT_LOCKED',
      'Demasiados intentos. Intenta de nuevo en unos minutos.',
      429,
    );
  }
  const hash = u?.activo && u.passwordHash ? u.passwordHash : null;
  const v = await verifyPassword(password, hash ?? HASH_FICTICIO);
  if (u && hash && v.ok) return { usuario: u, needsRehash: v.needsRehash };
  if (u?.activo) {
    const hasta = new Date(ahora.getTime() + MINUTOS_BLOQUEO * 60_000).toISOString();
    await repo.registrarFallo(db, u.id, hasta);
  }
  throw credencialesInvalidas(mensaje);
}

/** Crea la sesión y devuelve el token en claro (solo va a la cookie; en la BD queda su hash). */
async function nuevaSesion(db: Db, usuarioId: number, antes?: BatchItem<'sqlite'>) {
  const token = generarToken();
  const ahora = new Date();
  await db.batch([
    repo.borrarVencidas(db, usuarioId, ahora.toISOString()),
    repo.insertarSesion(db, usuarioId, await sha256Hex(token), venceEn(ahora)),
    ...(antes ? [antes] : []),
  ]);
  return token;
}

export async function login(db: Db, input: LoginInput) {
  const [u] = await repo.porEmail(db, input.email);
  const { usuario, needsRehash } = await exigirPassword(db, u, input.password);
  const nuevoHash = needsRehash ? await hashPassword(input.password) : undefined;
  const token = await nuevaSesion(db, usuario.id, repo.limpiarIntentos(db, usuario.id, nuevoHash));
  return { token, user: aUsuarioSesion(usuario) };
}

/** Solo desarrollo: sesión sin contraseña para el selector "Ver como". */
export async function devLogin(db: Db, email: string) {
  const [u] = await repo.porEmail(db, email);
  if (!u?.activo) throw credencialesInvalidas();
  const token = await nuevaSesion(db, u.id);
  return { token, user: aUsuarioSesion(u) };
}

export async function logout(db: Db, token: string | undefined) {
  if (token) await repo.borrarPorHash(db, await sha256Hex(token));
}

export async function cambiarPassword(
  db: Db,
  user: AuthUser,
  sesionId: number | null,
  input: CambiarPasswordInput,
) {
  const [u] = await repo.porId(db, user.id);
  await exigirPassword(db, u, input.actual, 'La contraseña actual es incorrecta');
  const hash = await hashPassword(input.nueva);
  await db.batch([
    repo.guardarPassword(db, user.id, hash),
    repo.borrarOtras(db, user.id, sesionId),
  ]);
  return { user: { ...user, debeCambiarPassword: false } };
}
