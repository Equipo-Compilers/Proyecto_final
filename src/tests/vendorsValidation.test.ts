// src/tests/vendorsValidation.test.ts
import { describe, expect, it } from 'vitest';
import {
  isValidMac,
  normalizeMac,
  sanitizeDeviceVendorFields,
  sanitizeLinkSpeed,
  validateDeviceVendorFields,
} from '../core/vendors';

describe('sanitizeDeviceVendorFields', () => {
  it('conserva los campos válidos de un switch Cisco', () => {
    const r = sanitizeDeviceVendorFields({
      vendor: 'cisco', model: 'cisco-catalyst-2960x-24ts-l', stpPriority: 4096, macAddress: '00:00:00:00:00:01',
    });
    expect(r.problems).toEqual([]);
    expect(r.fields).toEqual({
      vendor: 'cisco', model: 'cisco-catalyst-2960x-24ts-l', stpPriority: 4096, macAddress: '00:00:00:00:00:01',
    });
  });

  it('rechaza prioridad 5000 y MAC rara, y los omite', () => {
    const r = sanitizeDeviceVendorFields({ stpPriority: 5000, macAddress: 'hola' }, 'SW1');
    expect(r.fields).toEqual({});
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0]).toContain('SW1');
  });

  it('rechaza un modelo que no pertenece a la marca', () => {
    const r = sanitizeDeviceVendorFields({ vendor: 'tplink', model: 'cisco-isr-4321' });
    expect(r.fields.model).toBeUndefined();
    expect(r.problems).toHaveLength(1);
  });

  it('deduce la marca a partir del modelo si falta', () => {
    expect(sanitizeDeviceVendorFields({ model: 'cisco-isr-4321' }).fields.vendor).toBe('cisco');
  });

  it('rechaza marca y modelo desconocidos', () => {
    expect(sanitizeDeviceVendorFields({ vendor: 'huawei' }).problems).toHaveLength(1);
    expect(sanitizeDeviceVendorFields({ model: 'inventado' }).problems).toHaveLength(1);
  });

  it('un dispositivo sin campos nuevos queda igual (compatibilidad con JSON viejo)', () => {
    const r = sanitizeDeviceVendorFields({ id: 'a', kind: 'switch', label: 'A' });
    expect(r.fields).toEqual({});
    expect(r.problems).toEqual([]);
  });

  it('valida desde validateNetwork', () => {
    expect(validateDeviceVendorFields({ stpPriority: 5000 })).toHaveLength(1);
    expect(validateDeviceVendorFields({ stpPriority: 8192 })).toEqual([]);
  });
});

describe('isValidMac', () => {
  it('acepta los tres formatos habituales', () => {
    expect(isValidMac('aa:bb:cc:dd:ee:ff')).toBe(true);
    expect(isValidMac('AA-BB-CC-DD-EE-FF')).toBe(true);
    expect(isValidMac('aabb.ccdd.eeff')).toBe(true);
  });
  it('rechaza formatos mezclados o cortos', () => {
    expect(isValidMac('aa:bb-cc:dd:ee:ff')).toBe(false);
    expect(isValidMac('aa:bb:cc')).toBe(false);
    expect(isValidMac(42)).toBe(false);
  });
});

describe('sanitizeLinkSpeed', () => {
  it('acepta 1000 y omite velocidades raras', () => {
    expect(sanitizeLinkSpeed({ speedMbps: 1000 }).fields).toEqual({ speedMbps: 1000 });
    const bad = sanitizeLinkSpeed({ speedMbps: 7 });
    expect(bad.fields).toEqual({});
    expect(bad.problems).toHaveLength(1);
  });
  it('sin speedMbps no hay problema', () => {
    expect(sanitizeLinkSpeed({ id: 'l1' }).problems).toEqual([]);
  });
});

describe('normalizeMac', () => {
  it('lleva todos los formatos a AA:BB:CC:DD:EE:FF', () => {
    expect(normalizeMac('aabb.ccdd.eeff')).toBe('AA:BB:CC:DD:EE:FF');
    expect(normalizeMac('aa-bb-cc-dd-ee-ff')).toBe('AA:BB:CC:DD:EE:FF');
    expect(normalizeMac('aabbccddeeff')).toBe('AA:BB:CC:DD:EE:FF');
  });
  it('rechaza lo inválido', () => {
    expect(normalizeMac('hola')).toBeNull();
    expect(normalizeMac(5)).toBeNull();
  });
});
