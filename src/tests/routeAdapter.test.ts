// src/tests/routeAdapter.test.ts
import { describe, expect, it } from 'vitest';
import type { RoutingData } from '../core/model/algorithmResult';
import { getProfileById, runCommand } from '../core/vendors';
import { buildRouteEntries, linkSubnet, type RouteDevice, type RouteLink } from '../core/vendors/routeAdapter';

const router = (id: string, extra: Partial<RouteDevice> = {}): RouteDevice => ({
  id, kind: 'router', model: 'cisco-isr-4321', status: 'up', ...extra,
});
const link = (id: string, source: string, target: string, cost: number, extra: Partial<RouteLink> = {}): RouteLink => ({
  id, source, target, cost, status: 'up', speedMbps: 1000, ...extra,
});

// R1 --l1(10)-- R2 --l2(5)-- R3
const devices = [router('R1'), router('R2'), router('R3')];
const links = [link('l1', 'R1', 'R2', 10), link('l2', 'R2', 'R3', 5)];
const fromR1: RoutingData = {
  sourceId: 'R1',
  distances: { R1: 0, R2: 10, R3: 15 },
  predecessors: { R1: null, R2: 'R1', R3: 'R2' },
};

describe('direcciones', () => {
  it('cada enlace recibe su subred /24 en orden', () => {
    expect(linkSubnet(0)).toEqual({ prefix: '10.0.1.0', maskBits: 24, sourceAddress: '10.0.1.1', targetAddress: '10.0.1.2' });
    expect(linkSubnet(1).prefix).toBe('10.0.2.0');
    expect(linkSubnet(254).prefix).toBe('10.1.1.0');
  });
});

describe('buildRouteEntries', () => {
  it('R1: una conectada y una aprendida con siguiente salto e interfaz correctos', () => {
    const r = buildRouteEntries('R1', devices, links, fromR1);
    expect(r).toHaveLength(2);
    expect(r[0]).toEqual({ code: 'C', prefix: '10.0.1.0', maskBits: 24, interfaceName: 'GigabitEthernet0/0/0' });
    expect(r[1]).toEqual({
      code: 'O', prefix: '10.0.2.0', maskBits: 24, nextHop: '10.0.1.2',
      interfaceName: 'GigabitEthernet0/0/0', ad: 110, metric: 15,
    });
  });

  it('Bellman-Ford usa código R y distancia administrativa 120', () => {
    const r = buildRouteEntries('R1', devices, links, fromR1, 'bellmanFord');
    expect(r[1].code).toBe('R');
    expect(r[1].ad).toBe(120);
  });

  it('el router del medio tiene dos conectadas y ninguna aprendida', () => {
    const r = buildRouteEntries('R2', devices, links, { sourceId: 'R2', distances: { R1: 10, R2: 0, R3: 5 }, predecessors: { R1: 'R2', R2: null, R3: 'R2' } });
    expect(r.map((x) => x.code)).toEqual(['C', 'C']);
    expect(r.map((x) => x.interfaceName)).toEqual(['GigabitEthernet0/0/0', 'GigabitEthernet0/0/1']);
  });

  it('un enlace caído no aparece ni como conectada ni como aprendida', () => {
    const down = [links[0], { ...links[1], status: 'down' as const }];
    const r = buildRouteEntries('R1', devices, down, fromR1);
    expect(r.map((x) => x.prefix)).toEqual(['10.0.1.0']);
  });

  it('un destino sin camino (distancia null) se omite', () => {
    const r = buildRouteEntries('R1', devices, links, { ...fromR1, distances: { R1: 0, R2: 10, R3: null }, predecessors: { R1: null, R2: 'R1', R3: null } });
    expect(r).toHaveLength(2); // aún llega a la subred l2 por su extremo R2
    const isolated = buildRouteEntries('R1', devices, links, { sourceId: 'R1', distances: { R1: 0, R2: null, R3: null }, predecessors: { R1: null, R2: null, R3: null } });
    expect(isolated.map((x) => x.code)).toEqual(['C']);
  });

  it('sin ruteo (capa 2) o con ruteo de otro router solo hay conectadas', () => {
    expect(buildRouteEntries('R1', devices, links, undefined).map((x) => x.code)).toEqual(['C']);
    expect(buildRouteEntries('R2', devices, links, fromR1).map((x) => x.code)).toEqual(['C', 'C']);
  });

  it('ignora enlaces con switches y routers apagados', () => {
    const sw: RouteDevice = { id: 'S1', kind: 'switch', status: 'up' };
    const r = buildRouteEntries('R1', [...devices, sw], [...links, link('l3', 'R1', 'S1', 1)], fromR1);
    expect(r.every((x) => x.prefix !== '10.0.3.0')).toBe(true);
    const off = buildRouteEntries('R1', [devices[0], devices[1], router('R3', { status: 'down' })], links, fromR1);
    expect(off.map((x) => x.prefix)).toEqual(['10.0.1.0']);
  });

  it('con dos enlaces paralelos usa el de menor costo', () => {
    const par = [link('a', 'R1', 'R2', 10), link('b', 'R1', 'R2', 3), link('c', 'R2', 'R3', 5)];
    const r = buildRouteEntries('R1', devices, par, fromR1);
    const learned = r.find((x) => x.code === 'O')!;
    expect(learned.interfaceName).toBe('GigabitEthernet0/0/1'); // enlace "b" es el 2.º de R1
    expect(learned.nextHop).toBe('10.0.2.2');
  });
});

describe('show ip route con datos reales', () => {
  it('imprime en formato Cisco', () => {
    const routes = buildRouteEntries('R1', devices, links, fromR1);
    const out = runCommand('show ip route', { profile: getProfileById('cisco-isr-4321')!, routes }).output;
    expect(out).toContain('C        10.0.1.0/24 is directly connected, GigabitEthernet0/0/0');
    expect(out).toContain('O        10.0.2.0/24 [110/15] via 10.0.1.2, GigabitEthernet0/0/0');
  });
});
