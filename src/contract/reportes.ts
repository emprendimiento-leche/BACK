// Parámetros de los reportes (compartido con FRONT). Fechas = días de Lima, ambos inclusive.
import { z } from 'zod';
import { diasEntre, esFechaValida } from './fechas.ts';

export const MAX_DIAS_REPORTE = 366;
export const AGRUPACIONES = ['dia', 'semana', 'mes'] as const;
export type Agrupacion = (typeof AGRUPACIONES)[number];

const fecha = z.string().refine(esFechaValida, 'Fecha inválida (YYYY-MM-DD)');
const rangoBase = z.object({ desde: fecha, hasta: fecha });

function validarRango(v: { desde: string; hasta: string }, ctx: z.RefinementCtx) {
  const dias = diasEntre(v.desde, v.hasta) + 1;
  if (dias < 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['hasta'],
      message: '"hasta" no puede ser anterior a "desde"',
    });
  } else if (dias > MAX_DIAS_REPORTE) {
    ctx.addIssue({
      code: 'custom',
      path: ['hasta'],
      message: `El rango máximo es de ${MAX_DIAS_REPORTE} días`,
    });
  }
}

export const rangoQuery = rangoBase.superRefine(validarRango);
export const rangoAgrupadoQuery = rangoBase
  .extend({ agrupar: z.enum(AGRUPACIONES).default('dia') })
  .superRefine(validarRango);
// La serie por producto se lee mejor por semana: es el valor por defecto.
export const rangoSerieQuery = rangoBase
  .extend({ agrupar: z.enum(AGRUPACIONES).default('semana') })
  .superRefine(validarRango);
export type RangoQuery = z.output<typeof rangoQuery>;
export type RangoAgrupadoQuery = z.output<typeof rangoAgrupadoQuery>;
export type RangoSerieQuery = z.output<typeof rangoSerieQuery>;
