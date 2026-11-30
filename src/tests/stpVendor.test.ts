// src/tests/stpVendor.test.ts
// STP con perfiles de fabricante: red partida, costos por marca, terminal y JSON.
import { describe, expect, it } from 'vitest';
import { computeStpTopology, normalizeMacAddress } from '../core/algorithms/stp';
import { exportNetworkJson, parseNetworkJson } from '../core/io/networkJson';
import type { Device, Link, Network } from '../core/model/network';
import { runCommand, getProfileById } from '../core/vendors';
import { buildStpInputs, buildStpView, effectiveMac } from '../core/vendors/stpAdapter';

const CISCO = 'cisco-catalyst-2960x-24ts-l';
const TPLINK = 'tplink-jetstream-tl-sg3428';

const sw = (id: string, extra: Partial<Device> = {}): Device => ({
  id, kind: 'switch', label: id.toUpperCase(), position: { x: 0, y: 0 }, status: 'up', ...extra,
});
const lk = (id: string, source: string, target: string, extra: Partial<Link> = {}): Link => ({
  id, source, target, cost: 7, status: 'up', ...extra,
});
const run = (devices: Device[], links: Link[]) => {
  const i = buildStpInputs(devices, links);
  return computeStpTopology(i.switches, i.links);
};

describe('red partida: un root por grupo', () => {
  const devices = [sw('a'), sw('b'), sw('c'), sw('d')];
  const split = [lk('l1', 'a', 'b'), lk('l2', 'c', 'd')];

  it('dos grupos aislados eligen dos roots y todos tienen costo finito', () => {
    const sim = run(devices, split);
    expect(sim.partitionCount).toBe(2);
    expect(sim.rootSwitchIds).toHaveLength(2);
    for (const s of Object.values(sim.switches)) expect(Number.isFinite(s.rootPathCost)).toBe(true);
    expect(sim.rootBySwitch.a).toBe(sim.rootBySwitch.b);
    expect(sim.rootBySwitch.c).toBe(sim.rootBySwitch.d);
    expect(sim.rootBySwitch.a).not.toBe(sim.rootBySwitch.c);
  });

  it('cada switch no raíz de un grupo tiene su puerto raíz', () => {
    const sim = run(devices, split);
    const nonRoots = Object.values(sim.switches).filter((s) => !s.isRoot);
    expect(nonRoots).toHaveLength(2);
    for (const s of nonRoots) expect(s.rootPortEdgeId).not.toBeNull();
  });

  it('una red conectada sigue teniendo un solo root', () => {
    const sim = run(devices, [...split, lk('l3', 'b', 'c')]);
    expect(sim.partitionCount).toBe(1);
    expect(sim.rootSwitchIds).toEqual([sim.rootSwitchId]);
  });

  it('un enlace caído que parte la red crea un segundo grupo', () => {
    const connected = [lk('l1', 'a', 'b'), lk('l2', 'b', 'c')];
    const i = buildStpInputs([sw('a'), sw('b'), sw('c')], connected, ['l2']);
    expect(computeStpTopology(i.switches, i.links).partitionCount).toBe(2);
  });
});

describe('costos por marca en el STP', () => {
  const tri = (model: string) => ({
    devices: [sw('a', { model }), sw('b', { model }), sw('c', { model })],
    links: [
      lk('l1', 'a', 'b', { speedMbps: 1000 }),
      lk('l2', 'b', 'c', { speedMbps: 1000 }),
      lk('l3', 'a', 'c', { speedMbps: 1000 }),
    ],
  });

  it('la misma red en Cisco y en TP-Link da costos distintos', () => {
    const c = tri(CISCO), t = tri(TPLINK);
    const ci = buildStpInputs(c.devices, c.links);
    const ti = buildStpInputs(t.devices, t.links);
    expect(ci.links.map((l) => l.customCost)).toEqual([4, 4, 4]);
    expect(ti.links.map((l) => l.customCost)).toEqual([20000, 20000, 20000]);
    expect(computeStpTopology(ci.switches, ci.links).totalActiveCost).toBe(8);
    expect(computeStpTopology(ti.switches, ti.links).totalActiveCost).toBe(40000);
  });

  it('avisa de datos sin verificar solo cuando interviene TP-Link', () => {
    const c = tri(CISCO), t = tri(TPLINK);
    expect(buildStpInputs(c.devices, c.links).usedPendingData).toBe(false);
    expect(buildStpInputs(t.devices, t.links).usedPendingData).toBe(true);
  });

  it('sin velocidad se conserva el costo manual (compatibilidad)', () => {
    const i = buildStpInputs([sw('a', { model: CISCO }), sw('b', { model: CISCO })], [lk('l1', 'a', 'b')]);
    expect(i.links[0].customCost).toBe(7);
  });

  it('sin marca y con velocidad da el costo corto de siempre', () => {
    const i = buildStpInputs([sw('a'), sw('b')], [lk('l1', 'a', 'b', { speedMbps: 100 })]);
    expect(i.links[0].customCost).toBe(19);
    expect(i.usedPendingData).toBe(false);
  });

  it('un switch apagado queda fuera de la entrada', () => {
    const i = buildStpInputs([sw('a'), sw('b', { status: 'down' })], [lk('l1', 'a', 'b')]);
    expect(i.switches).toHaveLength(1);
    expect(i.links).toHaveLength(0);
  });
});

describe('MAC efectiva', () => {
  it('usa la propia o una de respaldo según la posición entre switches', () => {
    const devices: Device[] = [sw('a'), { ...sw('p'), kind: 'pc' }, sw('b', { macAddress: 'AA:BB:CC:DD:EE:FF' }), sw('c')];
    expect(effectiveMac(devices, 'b')).toBe('AA:BB:CC:DD:EE:FF');
    expect(effectiveMac(devices, 'c')).toBe(normalizeMacAddress(undefined, 3));
    expect(effectiveMac(devices, 'a')).toBe(normalizeMacAddress(undefined, 1));
  });
  it('coincide con la MAC que usa la simulación', () => {
    const devices = [sw('a'), sw('b'), sw('c')];
    const sim = run(devices, [lk('l1', 'a', 'b'), lk('l2', 'b', 'c')]);
    expect(sim.switches.c.macAddress).toBe(effectiveMac(devices, 'c'));
  });
});

describe('terminal con datos reales de STP', () => {
  const devices = [sw('a', { model: CISCO, stpPriority: 4096 }), sw('b', { model: CISCO }), sw('c', { model: CISCO })];
  const links = [
    lk('l1', 'a', 'b', { speedMbps: 1000 }),
    lk('l2', 'b', 'c', { speedMbps: 1000 }),
    lk('l3', 'a', 'c', { speedMbps: 1000 }),
  ];
  const sim = run(devices, links);
  const profile = getProfileById(CISCO)!;
  const out = (id: string) => {
    const view = buildStpView(sim, devices.find((d) => d.id === id)!, devices, links)!;
    return runCommand('show spanning-tree', { profile, stp: view }).output;
  };

  it('el switch con prioridad 4096 es la raíz y lo dice', () => {
    expect(out('a')).toContain('This bridge is the root');
    expect(out('a')).toContain('Priority    4097');
  });

  it('un switch no raíz muestra costo, puerto raíz y su tabla', () => {
    const o = out('b');
    expect(o).toContain('Cost        4');
    expect(o).toMatch(/Gi0\/1\s+Root LIS 4\s+128\.1\s+P2p/);
    expect(o).toContain('Root ID    Priority    4097');
  });

  it('el nombre de interfaz coincide con el orden de enlaces del dispositivo', () => {
    const view = buildStpView(sim, devices[1], devices, links)!;
    expect(view.ports.map((p) => p.interfaceName)).toEqual(['GigabitEthernet0/1', 'GigabitEthernet0/2']);
  });

  it('los puertos de un enlace caído no se listan', () => {
    const i = buildStpInputs(devices, links, ['l1']);
    const s2 = computeStpTopology(i.switches, i.links);
    const view = buildStpView(s2, devices[1], devices, links)!;
    expect(view.ports).toHaveLength(1);
  });
});

describe('JSON: marca, modelo, prioridad, MAC y velocidad sobreviven', () => {
  const net: Network = {
    name: 'prueba',
    devices: [
      sw('a', { vendor: 'cisco', model: CISCO, stpPriority: 4096, macAddress: '00:1A:2B:00:00:01' }),
      sw('b', { vendor: 'tplink', model: TPLINK }),
    ],
    links: [lk('l1', 'a', 'b', { speedMbps: 1000 })],
  };

  it('exportar e importar conserva todo', () => {
    const r = parseNetworkJson(exportNetworkJson(net));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.network.devices[0].vendor).toBe('cisco');
    expect(r.network.devices[0].model).toBe(CISCO);
    expect(r.network.devices[0].stpPriority).toBe(4096);
    expect(r.network.devices[0].macAddress).toBe('00:1A:2B:00:00:01');
    expect(r.network.links[0].speedMbps).toBe(1000);
  });

  it('una red vieja sin campos nuevos sigue importando', () => {
    const old = JSON.stringify({ devices: [{ id: 'a' }], links: [] });
    expect(parseNetworkJson(old).ok).toBe(true);
  });

  it('rechaza prioridad 5000, MAC rara y velocidad inválida con mensaje claro', () => {
    const bad = (patch: object, link: object = {}) =>
      parseNetworkJson(JSON.stringify({
        devices: [{ id: 'a', ...patch }, { id: 'b' }],
        links: [{ id: 'l', source: 'a', target: 'b', cost: 1, ...link }],
      }));
    const p = bad({ stpPriority: 5000 });
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.errors[0]).toContain('devices[0]');
    expect(bad({ macAddress: 'hola' }).ok).toBe(false);
    expect(bad({}, { speedMbps: 7 }).ok).toBe(false);
  });

  it('normaliza una MAC con formato Cisco al importar', () => {
    const r = parseNetworkJson(JSON.stringify({ devices: [{ id: 'a', macAddress: 'aabb.ccdd.eeff' }], links: [] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.network.devices[0].macAddress).toBe('AA:BB:CC:DD:EE:FF');
  });
});

describe('formato exacto de show spanning-tree', () => {
  it('Root ID y Bridge ID alineados como en IOS', () => {
    const devices = [sw('a', { model: CISCO }), sw('b', { model: CISCO })];
    const links = [lk('l1', 'a', 'b', { speedMbps: 1000 })];
    const s = run(devices, links);
    const view = buildStpView(s, devices[1], devices, links)!;
    const o = runCommand('show spanning-tree', { profile: getProfileById(CISCO)!, stp: view }).output;
    expect(o).toContain('  Root ID    Priority    32769');
    expect(o).toContain('  Bridge ID  Priority    32769  (priority 32768 sys-id-ext 1)');
  });
});
