// src/tests/vendors.test.ts
import { describe, expect, it } from 'vitest';
import {
  ALL_PROFILES,
  adminDistance,
  applyVendorCosts,
  bridgePriority,
  getProfileById,
  isValidBridgePriority,
  listProfiles,
  longStpCost,
  ospfInterfaceCost,
  pendingFields,
  shortStpCost,
  stpPortCost,
  type DeviceLike,
  type LinkLike,
} from '../core/vendors';

const sw = (id: string, model?: string, extra: Partial<DeviceLike> = {}): DeviceLike => ({
  id,
  kind: 'switch',
  model,
  ...extra,
});

describe('F6-1 · modelo de perfiles', () => {
  it('cada dato de cada perfil trae fuente y estado', () => {
    for (const p of ALL_PROFILES) {
      const fields = [
        p.stp.protocols, p.stp.defaultPriority, p.stp.costMethod,
        p.routing.protocols, p.routing.adminDistance, p.routing.ospfReferenceMbps, p.ports,
      ];
      for (const f of fields) {
        expect(f.source.length, `${p.id} sin fuente`).toBeGreaterThan(0);
        expect(['verified', 'reference', 'pending']).toContain(f.status);
      }
    }
  });

  it('los ids son únicos', () => {
    const ids = ALL_PROFILES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('F6-2 / F6-3 · registro', () => {
  it('hay perfiles Cisco y TP-Link, de switch y de router', () => {
    expect(listProfiles('cisco', 'switch').length).toBeGreaterThan(0);
    expect(listProfiles('cisco', 'router').length).toBeGreaterThan(0);
    expect(listProfiles('tplink', 'switch').length).toBeGreaterThan(0);
    expect(listProfiles('tplink', 'router').length).toBeGreaterThan(0);
  });

  it('el JetStream TL-SG3428 está verificado y no soporta OSPF', () => {
    const p = getProfileById('tplink-jetstream-tl-sg3428')!;
    expect(p.stp.protocols.status).toBe('verified');
    expect(p.routing.protocols.value).toEqual(['static']);
    expect(pendingFields(p)).toContain('Prioridad STP');
  });

  it('los routers TP-Link genéricos quedan marcados como pendientes', () => {
    expect(pendingFields(getProfileById('tplink-archer-generic')!)).toContain('Puertos');
  });
});

describe('F6-5 · costos STP', () => {
  it('método corto (tabla de CONTEXTO §10)', () => {
    expect([10, 100, 1000, 10000].map(shortStpCost)).toEqual([100, 19, 4, 2]);
  });
  it('método largo IEEE 802.1D-2004', () => {
    expect([10, 100, 1000, 10000].map(longStpCost)).toEqual([2_000_000, 200_000, 20_000, 2_000]);
  });
  it('Cisco usa método corto; TP-Link (pendiente) usa respaldo largo y lo avisa', () => {
    const cisco = stpPortCost(getProfileById('cisco-catalyst-2960x-24ts-l')!, 1000);
    const tp = stpPortCost(getProfileById('tplink-jetstream-tl-sg3428')!, 1000);
    expect(cisco).toEqual({ value: 4, usedPending: false });
    expect(tp).toEqual({ value: 20_000, usedPending: true });
  });
});

describe('F6-5 · prioridad de bridge', () => {
  it('usa la del perfil si el dispositivo no la editó', () => {
    expect(bridgePriority(sw('a', 'cisco-catalyst-2960x-24ts-l')).value).toBe(32768);
  });
  it('respeta la prioridad editada', () => {
    expect(bridgePriority(sw('a', undefined, { stpPriority: 4096 })).value).toBe(4096);
  });
  it('valida múltiplos de 4096', () => {
    expect(isValidBridgePriority(4096)).toBe(true);
    expect(isValidBridgePriority(32768)).toBe(true);
    expect(isValidBridgePriority(5000)).toBe(false);
    expect(isValidBridgePriority(65536)).toBe(false);
  });
});

describe('F6-5 · distancia administrativa y OSPF', () => {
  const isr = getProfileById('cisco-isr-4321')!;
  it('AD de Cisco', () => {
    expect(adminDistance(isr, 'connected').value).toBe(0);
    expect(adminDistance(isr, 'static').value).toBe(1);
    expect(adminDistance(isr, 'eigrp').value).toBe(90);
    expect(adminDistance(isr, 'ospf').value).toBe(110);
    expect(adminDistance(isr, 'rip').value).toBe(120);
  });
  it('perfil sin AD propia usa la referencia y lo marca como pendiente', () => {
    const tp = getProfileById('tplink-archer-generic')!;
    expect(adminDistance(tp, 'static')).toEqual({ value: 1, usedPending: true });
  });
  it('con referencia de 100 Mbps, 100M y 1G valen lo mismo; 10M vale 10', () => {
    expect(ospfInterfaceCost(isr, 10)!.value).toBe(10);
    expect(ospfInterfaceCost(isr, 100)!.value).toBe(1);
    expect(ospfInterfaceCost(isr, 1000)!.value).toBe(1);
  });
  it('un perfil sin OSPF devuelve null', () => {
    expect(ospfInterfaceCost(getProfileById('tplink-archer-generic')!, 1000)).toBeNull();
  });
});

describe('F6-10 (adelanto) · misma red, marcas distintas', () => {
  const link: LinkLike = { id: 'l1', source: 'a', target: 'b', cost: 1, speedMbps: 1000 };

  it('toda Cisco vs toda TP-Link da costos distintos', () => {
    const cisco = applyVendorCosts(
      [sw('a', 'cisco-catalyst-2960x-24ts-l'), sw('b', 'cisco-catalyst-2960xr-24ts-i')], [link], 'stp');
    const tp = applyVendorCosts(
      [sw('a', 'tplink-jetstream-tl-sg3428'), sw('b', 'tplink-jetstream-tl-sg3428')], [link], 'stp');
    expect(cisco.links[0].cost).toBe(4);
    expect(cisco.usedPendingData).toBe(false);
    expect(tp.links[0].cost).toBe(20_000);
    expect(tp.usedPendingData).toBe(true);
  });

  it('mezcla de marcas: el enlace toma el mayor de los dos extremos', () => {
    const r = applyVendorCosts(
      [sw('a', 'cisco-catalyst-2960x-24ts-l'), sw('b', 'tplink-jetstream-tl-sg3428')], [link], 'stp');
    expect(r.details[0]).toMatchObject({ sourceEnd: 4, targetEnd: 20_000, cost: 20_000 });
  });

  it('un enlace sin velocidad conserva su costo manual', () => {
    const manual: LinkLike = { id: 'm', source: 'a', target: 'b', cost: 7 };
    const r = applyVendorCosts([sw('a'), sw('b')], [manual], 'stp');
    expect(r.links[0].cost).toBe(7);
    expect(r.details).toHaveLength(0);
  });

  it('en STP los equipos finales no cuentan; en OSPF solo routers con OSPF', () => {
    const pc: DeviceLike = { id: 'p', kind: 'pc' };
    const l: LinkLike = { id: 'x', source: 'a', target: 'p', cost: 1, speedMbps: 100 };
    expect(applyVendorCosts([sw('a'), pc], [l], 'stp').links[0].cost).toBe(19);
    const r1: DeviceLike = { id: 'r1', kind: 'router', model: 'cisco-isr-4321' };
    const r2: DeviceLike = { id: 'r2', kind: 'router', model: 'cisco-isr-4321' };
    const lr: LinkLike = { id: 'y', source: 'r1', target: 'r2', cost: 1, speedMbps: 10 };
    expect(applyVendorCosts([r1, r2], [lr], 'ospf').links[0].cost).toBe(10);
  });
});
