import { describe, expect, it } from 'vitest';
import {
  CLAVES_PLANTILLA,
  ESTADOS_PEDIDO,
  listaPedidos,
  PLANTILLAS_WHATSAPP_DEFAULT,
  plantillaPara,
  renderPlantilla,
  telefonoWhatsApp,
  urlWhatsApp,
} from '../src/contract/index.ts';

describe('plantillaPara', () => {
  it('pendiente y cancelado no tienen plantilla; el resto sí, y es una clave válida', () => {
    expect(plantillaPara('pendiente')).toBeNull();
    expect(plantillaPara('cancelado')).toBeNull();
    for (const e of ESTADOS_PEDIDO.filter((x) => x !== 'pendiente' && x !== 'cancelado')) {
      expect(CLAVES_PLANTILLA).toContain(plantillaPara(e));
    }
    expect(plantillaPara('listo_retiro')).toBe('wa_listo_retiro');
  });
});

describe('telefonoWhatsApp', () => {
  it.each([
    ['987654321', '51987654321'],
    ['+51 987 654 321', '51987654321'],
    ['987-654-321', '51987654321'],
    ['51987654321', '51987654321'],
    [' (+51) 987.654.321 ', '51987654321'],
  ])('normaliza %s', (entrada, esperado) => {
    expect(telefonoWhatsApp(entrada)).toBe(esperado);
  });

  it.each(['', '12345678', '887654321', '9876543210', '+52987654321', 'abc', '014567890'])(
    'rechaza %s',
    (entrada) => {
      expect(telefonoWhatsApp(entrada)).toBeNull();
    },
  );

  it('null y undefined dan null', () => {
    expect(telefonoWhatsApp(null)).toBeNull();
    expect(telefonoWhatsApp(undefined)).toBeNull();
  });
});

describe('renderPlantilla', () => {
  it('reemplaza placeholders y usa solo el primer nombre del cliente', () => {
    const t = renderPlantilla('Hola {cliente}, pedido #{pedido} por {total}', {
      cliente: 'María Fernanda Quispe',
      pedido: 12,
      total: 'S/ 25.00',
    });
    expect(t).toBe('Hola María, pedido #12 por S/ 25.00');
  });

  it('deja vacíos los placeholders sin valor y los desconocidos intactos', () => {
    expect(renderPlantilla('Total {total} ({resumen}) {otro}', { total: 'S/ 1.00' })).toBe(
      'Total S/ 1.00 () {otro}',
    );
    expect(renderPlantilla('A {saldo} B', { saldo: null })).toBe('A B');
  });

  it('las plantillas por defecto solo usan placeholders conocidos y se renderizan completas', () => {
    for (const t of Object.values(PLANTILLAS_WHATSAPP_DEFAULT)) {
      const r = renderPlantilla(t, {
        cliente: 'Ana',
        pedido: 1,
        negocio: 'Lácteos',
        total: 'S/ 10.00',
        saldo: 'S/ 5.00',
        resumen: '1 u Queso',
        enlace: 'https://x/seguimiento/abc',
        fecha_compromiso: '2026-01-01',
      });
      expect(r).not.toMatch(/\{\w+\}/);
    }
  });
});

describe('urlWhatsApp', () => {
  it('arma el enlace wa.me con el texto codificado', () => {
    expect(urlWhatsApp('987 654 321', 'Hola Ana & ¿cómo estás?')).toBe(
      `https://wa.me/51987654321?text=${encodeURIComponent('Hola Ana & ¿cómo estás?')}`,
    );
  });
  it('teléfono inválido da null', () => {
    expect(urlWhatsApp('123', 'x')).toBeNull();
  });
});

describe('listaPedidos', () => {
  it('singular, dos y tres o más', () => {
    expect(listaPedidos([1025])).toBe('tu pedido #1025');
    expect(listaPedidos([1025, 2])).toBe('tus pedidos #1025 y #2');
    expect(listaPedidos([1, 2, 3])).toBe('tus pedidos #1, #2 y #3');
    expect(listaPedidos([])).toBe('');
  });

  it('el cobro usa {pedidos}; {pedido} y plantillas antiguas siguen funcionando', () => {
    const cobro = PLANTILLAS_WHATSAPP_DEFAULT.wa_cobro;
    expect(renderPlantilla(cobro, { pedidos: listaPedidos([1, 2]), saldo: 'S/ 5' })).toContain(
      'por tus pedidos #1 y #2.',
    );
    expect(renderPlantilla(cobro, { pedido: 7 })).toContain('por tu pedido #7.');
    expect(renderPlantilla('por tu pedido #{pedido}', { pedido: 7 })).toBe('por tu pedido #7');
  });
});
