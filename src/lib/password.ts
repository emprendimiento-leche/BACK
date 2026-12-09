// Contraseñas con PBKDF2-SHA256 (WebCrypto). Formato: pbkdf2-sha256$<iter>$<sal b64>$<hash b64>.

/**
 * 10 000 iteraciones: es lo que cabe en los 10 ms de CPU por petición del plan gratuito.
 * El número viaja dentro del hash, así que subirlo no rompe los existentes: se re-hashean al ingresar.
 */
export const PASSWORD_ITERATIONS = 10_000;

const PREFIJO = 'pbkdf2-sha256';
const BYTES_SAL = 16;
const BYTES_HASH = 32;
const MAX_ITERACIONES = 1_000_000;

export type VerificacionPassword = { ok: boolean; needsRehash: boolean };

const aBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

function deBase64(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

async function derivar(password: string, sal: Uint8Array<ArrayBuffer>, iteraciones: number) {
  const clave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteraciones },
    clave,
    BYTES_HASH * 8,
  );
  return new Uint8Array(bits);
}

/** `sal` solo se pasa en pruebas (vectores fijos); en uso normal es aleatoria. */
export async function hashPassword(
  password: string,
  iteraciones = PASSWORD_ITERATIONS,
  sal: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(BYTES_SAL)),
): Promise<string> {
  const hash = await derivar(password, sal, iteraciones);
  return `${PREFIJO}$${iteraciones}$${aBase64(sal)}$${aBase64(hash)}`;
}

function parsear(guardado: string) {
  const partes = guardado.split('$');
  if (partes.length !== 4 || partes[0] !== PREFIJO) return null;
  const [, iterTxt = '', salTxt = '', hashTxt = ''] = partes;
  if (!/^\d+$/.test(iterTxt)) return null;
  const iteraciones = Number(iterTxt);
  if (iteraciones < 1 || iteraciones > MAX_ITERACIONES) return null;
  const sal = deBase64(salTxt);
  const hash = deBase64(hashTxt);
  if (!sal || sal.length === 0 || hash?.length !== BYTES_HASH) return null;
  return { iteraciones, sal, hash };
}

/** Comparación en tiempo constante: no corta en el primer byte distinto. */
function iguales(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function verifyPassword(
  password: string,
  guardado: string,
): Promise<VerificacionPassword> {
  const p = parsear(guardado);
  if (!p) return { ok: false, needsRehash: false };
  const calculado = await derivar(password, p.sal, p.iteraciones);
  const ok = iguales(calculado, p.hash);
  return { ok, needsRehash: ok && p.iteraciones < PASSWORD_ITERATIONS };
}
