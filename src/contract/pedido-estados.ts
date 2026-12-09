// Máquina de estados del pedido (se usa desde la fase 3; compartida con FRONT).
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
