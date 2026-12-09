import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../env.ts';

export const SESION_COOKIE = 'leche_sesion';
export const SESION_DIAS = 30;
const SESION_SEGUNDOS = SESION_DIAS * 24 * 60 * 60;

/** 32 bytes aleatorios en base64url (sin relleno). */
export function generarToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** En la BD solo se guarda este hash, nunca el token. */
export async function sha256Hex(texto: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const venceEn = (ahora = new Date()) =>
  new Date(ahora.getTime() + SESION_SEGUNDOS * 1000).toISOString();

// `Secure` solo se omite en desarrollo (http local).
const opciones = (c: Context<AppEnv>) => ({
  httpOnly: true,
  sameSite: 'Strict' as const,
  path: '/',
  secure: c.env.ENVIRONMENT !== 'development',
});

export const fijarCookieSesion = (c: Context<AppEnv>, token: string) =>
  setCookie(c, SESION_COOKIE, token, { ...opciones(c), maxAge: SESION_SEGUNDOS });

export const borrarCookieSesion = (c: Context<AppEnv>) =>
  deleteCookie(c, SESION_COOKIE, opciones(c));

export const leerCookieSesion = (c: Context<AppEnv>) => getCookie(c, SESION_COOKIE);
