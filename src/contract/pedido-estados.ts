// Máquina de estados del pedido (compartida con FRONT).
import type { Rol } from './constantes.ts';

export const ESTADOS_PEDIDO = [
  'pendiente',
  'confirmado',
  'preparado',
  'enviado',
  'entregado',
  'listo_retiro',
  'retirado',
  'cancelado',
] as const;
export const TIPOS_ENTREGA = ['despacho', 'retiro', 'mostrador'] as const;
export type EstadoPedido = (typeof ESTADOS_PEDIDO)[number];
export type TipoEntrega = (typeof TIPOS_ENTREGA)[number];

type Mapa = Record<EstadoPedido, readonly EstadoPedido[]>;

const TRANSICIONES: Record<TipoEntrega, Mapa> = {
  despacho: {
    pendiente: ['confirmado', 'cancelado'],
    confirmado: ['preparado', 'cancelado'],
    preparado: ['enviado', 'cancelado'],
    enviado: ['entregado', 'preparado'], // enviado→preparado: no se entregó (nota obligatoria)
    entregado: [],
    listo_retiro: [],
    retirado: [],
    cancelado: [],
  },
  retiro: {
    pendiente: ['confirmado', 'cancelado'],
    confirmado: ['preparado', 'cancelado'],
    preparado: ['listo_retiro', 'cancelado'],
    listo_retiro: ['retirado', 'cancelado'],
    enviado: [],
    entregado: [],
    retirado: [],
    cancelado: [],
  },
  // El mostrador se crea ya como entregado y no tiene transiciones.
  mostrador: {
    pendiente: [],
    confirmado: [],
    preparado: [],
    enviado: [],
    entregado: [],
    listo_retiro: [],
    retirado: [],
    cancelado: [],
  },
};

export const ESTADOS_FINALES: readonly EstadoPedido[] = ['entregado', 'retirado', 'cancelado'];
/** Pedidos abiertos: todo lo que aún no terminó (no entregado, retirado ni cancelado). */
export const ESTADOS_ABIERTOS: readonly EstadoPedido[] = ESTADOS_PEDIDO.filter(
  (e) => !ESTADOS_FINALES.includes(e),
);
export const ESTADOS_COMPROMETEN_STOCK: readonly EstadoPedido[] = [
  'confirmado',
  'preparado',
  'enviado',
  'listo_retiro',
];

export const ESTADO_LABEL: Record<EstadoPedido, string> = {
  pendiente: 'Pendiente',
  confirmado: 'Confirmado',
  preparado: 'Preparado',
  enviado: 'Enviado',
  entregado: 'Entregado',
  listo_retiro: 'Listo para retiro',
  retirado: 'Retirado',
  cancelado: 'Cancelado',
};

export function siguientesEstados(tipo: TipoEntrega, desde: EstadoPedido): readonly EstadoPedido[] {
  return TRANSICIONES[tipo][desde];
}

export function puedeTransicionar(
  tipo: TipoEntrega,
  desde: EstadoPedido,
  hacia: EstadoPedido,
): boolean {
  return siguientesEstados(tipo, desde).includes(hacia);
}

/** Volver de enviado a preparado (no se entregó) exige una nota. */
export function requiereNota(desde: EstadoPedido, hacia: EstadoPedido): boolean {
  return desde === 'enviado' && hacia === 'preparado';
}

/** Estados a los que bodega puede mover un pedido (preparación y salida). */
const ESTADOS_BODEGA: readonly EstadoPedido[] = ['preparado', 'enviado', 'listo_retiro'];

/**
 * Transición válida Y permitida para el rol. Admin y ventas: todas las válidas;
 * bodega: solo hacia preparado, enviado y listo_retiro.
 */
export function puedeCambiarEstado(
  rol: Rol,
  tipo: TipoEntrega,
  desde: EstadoPedido,
  hacia: EstadoPedido,
): boolean {
  if (!puedeTransicionar(tipo, desde, hacia)) return false;
  return rol === 'bodega' ? ESTADOS_BODEGA.includes(hacia) : true;
}

/** Estados a los que el rol puede mover el pedido desde `desde`. */
export function siguientesEstadosPara(
  rol: Rol,
  tipo: TipoEntrega,
  desde: EstadoPedido,
): EstadoPedido[] {
  return siguientesEstados(tipo, desde).filter((h) => puedeCambiarEstado(rol, tipo, desde, h));
}
