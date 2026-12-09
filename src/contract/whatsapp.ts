// Plantillas de WhatsApp: funciones puras compartidas con FRONT.
import type { EstadoPedido } from './pedido-estados.ts';

export const CLAVES_PLANTILLA = [
  'wa_confirmado',
  'wa_preparado',
  'wa_enviado',
  'wa_listo_retiro',
  'wa_entregado',
  'wa_retirado',
  'wa_cobro',
] as const;
export type ClavePlantilla = (typeof CLAVES_PLANTILLA)[number];

export const PLACEHOLDERS = [
  'cliente',
  'pedido',
  'pedidos',
  'negocio',
  'total',
  'saldo',
  'resumen',
  'enlace',
  'fecha_compromiso',
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
export type ValoresPlantilla = Partial<Record<Placeholder, string | number | null | undefined>>;

/**
 * Frase con los pedidos de un cobro: "tu pedido #1025", "tus pedidos #1025 y #2",
 * "tus pedidos #1, #2 y #3". Es el valor de `{pedidos}`.
 */
export function listaPedidos(ids: readonly (number | string)[]): string {
  const marcas = ids.map((id) => `#${id}`);
  const ultimo = marcas.at(-1);
  if (ultimo === undefined) return '';
  if (marcas.length === 1) return `tu pedido ${ultimo}`;
  return `tus pedidos ${marcas.slice(0, -1).join(', ')} y ${ultimo}`;
}

export const PLANTILLAS_WHATSAPP_DEFAULT: Record<ClavePlantilla, string> = {
  wa_confirmado:
    'Hola {cliente}, confirmamos tu pedido #{pedido} ({resumen}) por {total}. Puedes ver su estado aquí: {enlace}. — {negocio}',
  wa_preparado:
    'Hola {cliente}, tu pedido #{pedido} ya está preparado. Pronto te contamos el siguiente paso. Estado: {enlace}. — {negocio}',
  wa_enviado:
    'Hola {cliente}, tu pedido #{pedido} ya va en camino. Puedes seguirlo aquí: {enlace}. — {negocio}',
  wa_listo_retiro:
    'Hola {cliente}, tu pedido #{pedido} está listo: ya puedes recogerlo. Te esperamos. — {negocio}',
  wa_entregado:
    'Hola {cliente}, tu pedido #{pedido} fue entregado. ¡Gracias por tu compra! — {negocio}',
  wa_retirado:
    'Hola {cliente}, gracias por recoger tu pedido #{pedido}. ¡Que lo disfrutes! — {negocio}',
  wa_cobro:
    'Hola {cliente}, te recordamos con cariño que tienes un saldo pendiente de {saldo} por {pedidos}. ¡Gracias por tu apoyo! — {negocio}',
};

const PLANTILLA_POR_ESTADO: Partial<Record<EstadoPedido, ClavePlantilla>> = {
  confirmado: 'wa_confirmado',
  preparado: 'wa_preparado',
  enviado: 'wa_enviado',
  listo_retiro: 'wa_listo_retiro',
  entregado: 'wa_entregado',
  retirado: 'wa_retirado',
};

/** Clave de la plantilla de un estado; `null` para pendiente y cancelado (no se avisa). */
export function plantillaPara(estado: EstadoPedido): ClavePlantilla | null {
  return PLANTILLA_POR_ESTADO[estado] ?? null;
}

const primerNombre = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? '';

/**
 * Reemplaza los placeholders conocidos; los que no tienen valor quedan vacíos y los
 * desconocidos se dejan tal cual. `{cliente}` usa solo el primer nombre.
 */
export function renderPlantilla(texto: string, valores: ValoresPlantilla): string {
  return texto
    .replace(/\{(\w+)\}/g, (completo, clave: string) => {
      if (!(PLACEHOLDERS as readonly string[]).includes(clave)) return completo;
      // Plantillas guardadas con `{pedido}` siguen funcionando; `{pedidos}` sin valor se
      // deriva del número de pedido.
      const v =
        clave === 'pedidos' && valores.pedidos == null && valores.pedido != null
          ? `tu pedido #${valores.pedido}`
          : valores[clave as Placeholder];
      if (v === null || v === undefined) return '';
      return clave === 'cliente' ? primerNombre(String(v)) : String(v);
    })
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** Celular peruano → `51XXXXXXXXX`; `null` si no son 9 dígitos que empiezan con 9. */
export function telefonoWhatsApp(telefono: string | null | undefined): string | null {
  if (!telefono) return null;
  let d = telefono.replace(/[\s\-().]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.length === 11 && d.startsWith('51')) d = d.slice(2);
  return /^9\d{8}$/.test(d) ? `51${d}` : null;
}

/** Enlace `wa.me` con el texto ya codificado; `null` si el teléfono no es válido. */
export function urlWhatsApp(telefono: string | null | undefined, texto: string): string | null {
  const t = telefonoWhatsApp(telefono);
  return t ? `https://wa.me/${t}?text=${encodeURIComponent(texto)}` : null;
}
