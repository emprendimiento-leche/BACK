// Consulta de DNI/RUC (compartido con FRONT). Validación pura, sin dependencias de red.
import { z } from 'zod';

export const TIPOS_CONSULTA = ['DNI', 'RUC'] as const;
export const FUENTES_DOCUMENTO = ['cache', 'reniec', 'sunat', 'demo'] as const;
export type TipoConsulta = (typeof TIPOS_CONSULTA)[number];
export type FuenteDocumento = (typeof FUENTES_DOCUMENTO)[number];

const PREFIJOS_RUC = ['10', '15', '16', '17', '20'];
const PESOS_RUC = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

export const dniValido = (numero: string): boolean => /^\d{8}$/.test(numero);

/** RUC de 11 dígitos, prefijo válido y dígito verificador módulo 11. */
export function rucValido(numero: string): boolean {
  if (!/^\d{11}$/.test(numero)) return false;
  if (!PREFIJOS_RUC.includes(numero.slice(0, 2))) return false;
  let suma = 0;
  for (let i = 0; i < 10; i++) suma += Number(numero[i]) * (PESOS_RUC[i] ?? 0);
  const resto = 11 - (suma % 11);
  const digito = resto === 10 ? 0 : resto === 11 ? 1 : resto;
  return digito === Number(numero[10]);
}

export const consultaDocumentoQuery = z
  .object({ tipo: z.enum(TIPOS_CONSULTA), numero: z.string().trim() })
  .superRefine((v, ctx) => {
    const ok = v.tipo === 'DNI' ? dniValido(v.numero) : rucValido(v.numero);
    if (!ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['numero'],
        message: v.tipo === 'DNI' ? 'El DNI debe tener 8 dígitos' : 'RUC inválido',
      });
    }
  });
export type ConsultaDocumentoQuery = z.output<typeof consultaDocumentoQuery>;

export type DatosDocumento = {
  nombre: string;
  direccion?: string | null;
  distrito?: string | null;
  provincia?: string | null;
  departamento?: string | null;
  estado?: string | null;
  condicion?: string | null;
};
