import { describe, expect, it } from 'vitest';
import { hashPassword, PASSWORD_ITERATIONS, verifyPassword } from '../src/lib/password.ts';

const VECTOR =
  'pbkdf2-sha256$10000$MDEyMzQ1Njc4OWFiY2RlZg==$zPe7Wxyg/lp/fF6A7inMqeyxX/X70KyNLjSqGPqsV3k=';

describe('password', () => {
  it('reproduce el vector de referencia de DB/scripts/hash-password.mjs', async () => {
    const sal = new TextEncoder().encode('0123456789abcdef');
    expect(await hashPassword('leche12345', 10_000, sal)).toBe(VECTOR);
  });

  it('verifica el vector y rechaza una contraseña distinta', async () => {
    expect(await verifyPassword('leche12345', VECTOR)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword('leche12346', VECTOR)).ok).toBe(false);
    expect((await verifyPassword('', VECTOR)).ok).toBe(false);
  });

  it('hash y verify son consistentes y la sal es aleatoria', async () => {
    const a = await hashPassword('otra-clave-larga');
    const b = await hashPassword('otra-clave-larga');
    expect(a).not.toBe(b);
    expect(a.startsWith(`pbkdf2-sha256$${PASSWORD_ITERATIONS}$`)).toBe(true);
    expect((await verifyPassword('otra-clave-larga', a)).ok).toBe(true);
  });

  it('pide re-hash si las iteraciones son menores a las actuales', async () => {
    const viejo = await hashPassword('clave-de-prueba', 1000);
    expect(await verifyPassword('clave-de-prueba', viejo)).toEqual({ ok: true, needsRehash: true });
  });

  it('formatos inválidos dan false sin lanzar', async () => {
    const malos = [
      '',
      'texto',
      'bcrypt$10000$MDEyMzQ1Njc4OWFiY2RlZg==$zPe7Wxyg/lp/fF6A7inMqeyxX/X70KyNLjSqGPqsV3k=',
      'pbkdf2-sha256$abc$MDEyMzQ1Njc4OWFiY2RlZg==$zPe7Wxyg/lp/fF6A7inMqeyxX/X70KyNLjSqGPqsV3k=',
      'pbkdf2-sha256$0$MDEyMzQ1Njc4OWFiY2RlZg==$zPe7Wxyg/lp/fF6A7inMqeyxX/X70KyNLjSqGPqsV3k=',
      'pbkdf2-sha256$10000$!!!$zPe7Wxyg/lp/fF6A7inMqeyxX/X70KyNLjSqGPqsV3k=',
      'pbkdf2-sha256$10000$MDEyMzQ1Njc4OWFiY2RlZg==$corto',
      'pbkdf2-sha256$10000$MDEyMzQ1Njc4OWFiY2RlZg==',
    ];
    for (const m of malos) {
      expect(await verifyPassword('leche12345', m)).toEqual({ ok: false, needsRehash: false });
    }
  });
});
