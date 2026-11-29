// src/tests/vendorsConfig.test.ts
// F6-6, F6-7, F6-8 y F6-10: configuración, guía, terminal y mezcla de marcas.
import { describe, expect, it } from 'vitest';
import {
  applyVendorCosts,
  buildCiscoInput,
  generateCiscoConfig,
  getProfileById,
  runCommand,
  showSpanningTree,
  tplinkGuide,
  type DeviceLike,
  type LinkLike,
  type StpView,
} from '../core/vendors';

type Dev = DeviceLike & { label: string };
const dev = (id: string, kind: string, model: string, extra: Partial<Dev> = {}): Dev => ({
  id, kind, model, label: id.toUpperCase(), ...extra,
});

// Triángulo de switches con marcas mezcladas
const devices: Dev[] = [
  dev('s1', 'switch', 'cisco-catalyst-2960x-24ts-l', { stpPriority: 4096 }),
  dev('s2', 'switch', 'tplink-jetstream-tl-sg3428'),
  dev('s3', 'switch', 'cisco-catalyst-2960xr-24ts-i'),
];
const links: LinkLike[] = [
  { id: 'l1', source: 's1', target: 's2', cost: 1, speedMbps: 1000 },
  { id: 'l2', source: 's2', target: 's3', cost: 1, speedMbps: 100 },
  { id: 'l3', source: 's1', target: 's3', cost: 1, speedMbps: 1000 },
];

describe('F6-6 · configuración Cisco', () => {
  it('reproduce el formato del ejemplo del contexto (modo, prioridad, costos)', () => {
    const input = buildCiscoInput(devices[0], devices, links)!;
    const text = generateCiscoConfig(input);
    expect(text).toContain('hostname S1');
    expect(text).toContain('spanning-tree mode rapid-pvst');
    expect(text).toContain('spanning-tree vlan 1 priority 4096');
    expect(text).toContain('interface GigabitEthernet0/1');
    expect(text).toContain(' spanning-tree cost 4');
  });

  it('el costo sale del perfil del propio dispositivo, no del vecino TP-Link', () => {
    const text = generateCiscoConfig(buildCiscoInput(devices[0], devices, links)!);
    expect(text).not.toContain('20000');
  });

  it('usa FastEthernet y costo 19 en un enlace de 100 Mbps', () => {
    const text = generateCiscoConfig(buildCiscoInput(devices[2], devices, links)!);
    expect(text).toContain('interface FastEthernet0/1');
    expect(text).toContain(' spanning-tree cost 19');
  });

  it('un router lleva costo OSPF y no lleva líneas de STP', () => {
    const r1 = dev('r1', 'router', 'cisco-isr-4321');
    const r2 = dev('r2', 'router', 'cisco-isr-4321');
    const l: LinkLike = { id: 'x', source: 'r1', target: 'r2', cost: 1, speedMbps: 10 };
    const input = buildCiscoInput(r1, [r1, r2], [l], {
      ospf: { processId: 1, networks: [{ network: '10.0.0.0', wildcard: '0.0.0.255', area: 0 }] },
    })!;
    const text = generateCiscoConfig(input);
    expect(text).toContain('interface FastEthernet0/0/0');
    expect(text).toContain(' ip ospf cost 10');
    expect(text).toContain('router ospf 1');
    expect(text).toContain(' network 10.0.0.0 0.0.0.255 area 0');
    expect(text).not.toContain('spanning-tree');
  });

  it('un dispositivo TP-Link no genera texto Cisco', () => {
    expect(buildCiscoInput(devices[1], devices, links)).toBeNull();
  });

  it('rechaza prioridades que no son múltiplo de 4096', () => {
    const input = buildCiscoInput(devices[0], devices, links)!;
    input.stp!.priority = 5000;
    expect(() => generateCiscoConfig(input)).toThrow();
  });
});

describe('F6-7 · guía TP-Link', () => {
  it('todo paso con ruta o sin verificar queda marcado y con aviso de aproximado', () => {
    const g = tplinkGuide(getProfileById('tplink-jetstream-tl-sg3428')!, 'stp', { priority: 8192 });
    expect(g.notice).toContain('aproximada');
    expect(g.steps.some((s) => s.path === 'L2 Features → Spanning Tree')).toBe(true);
    expect(g.steps.some((s) => s.text.includes('8192'))).toBe(true);
    expect(g.steps.every((s) => s.confidence === 'reference' || s.confidence === 'pending')).toBe(true);
  });
  it('ruta estática en Archer usa la ruta de referencia', () => {
    const g = tplinkGuide(getProfileById('tplink-archer-generic')!, 'staticRoute');
    expect(g.steps.some((s) => s.path === 'Advanced → Network → Advanced Routing')).toBe(true);
  });
  it('STP en un router no aplica', () => {
    expect(tplinkGuide(getProfileById('tplink-archer-generic')!, 'stp').notApplicable).toBe(true);
  });
});

describe('F6-8 · mini-terminal', () => {
  const profile = getProfileById('cisco-catalyst-2960x-24ts-l')!;
  const stp: StpView = {
    vlan: 1,
    protocol: 'rpvst',
    rootBridge: { priority: 4096, mac: '0001.0001.0001' },
    bridge: { priority: 32768, mac: '0003.0003.0003' },
    rootCost: 4,
    ports: [
      { interfaceName: 'GigabitEthernet0/1', portNumber: 1, role: 'root', state: 'forwarding', cost: 4 },
      { interfaceName: 'GigabitEthernet0/2', portNumber: 2, role: 'alternate', state: 'blocking', cost: 4 },
    ],
  };

  it('show spanning-tree imprime raíz, puente y tabla de puertos', () => {
    const out = showSpanningTree(stp);
    expect(out).toContain('VLAN0001');
    expect(out).toContain('protocol rstp');
    expect(out).toContain('Priority    4097');
    expect(out).toContain('Port        1 (GigabitEthernet0/1)');
    expect(out).toMatch(/Gi0\/1\s+Root FWD 4\s+128\.1\s+P2p/);
    expect(out).toMatch(/Gi0\/2\s+Altn BLK 4\s+128\.2\s+P2p/);
  });

  it('si el switch es la raíz lo dice', () => {
    const root: StpView = { ...stp, rootBridge: stp.bridge, rootCost: 0, ports: [] };
    expect(showSpanningTree(root)).toContain('This bridge is the root');
  });

  it('acepta abreviaturas y rechaza comandos inválidos', () => {
    expect(runCommand('sh span', { profile, stp }).output).toContain('VLAN0001');
    expect(runCommand('show banana', { profile }).ok).toBe(false);
    expect(runCommand('show', { profile }).output).toContain('Incomplete');
  });

  it('show ip route en un router muestra conectadas y OSPF', () => {
    const isr = getProfileById('cisco-isr-4321')!;
    const out = runCommand('show ip route', {
      profile: isr,
      routes: [
        { code: 'C', prefix: '10.0.1.0', maskBits: 24, interfaceName: 'GigabitEthernet0/0/0' },
        { code: 'O', prefix: '10.0.2.0', maskBits: 24, nextHop: '10.0.1.2', interfaceName: 'GigabitEthernet0/0/0', ad: 110, metric: 2 },
      ],
    }).output;
    expect(out).toContain('C        10.0.1.0/24 is directly connected, GigabitEthernet0/0/0');
    expect(out).toContain('O        10.0.2.0/24 [110/2] via 10.0.1.2, GigabitEthernet0/0/0');
  });

  it('un switch L2 avisa que no hay ruteo; TP-Link avisa formato pendiente', () => {
    expect(runCommand('show ip route', { profile }).output).toContain('no disponible');
    const tp = getProfileById('tplink-jetstream-tl-sg3428')!;
    expect(runCommand('show spanning-tree', { profile: tp }).ok).toBe(false);
  });
});

describe('F6-10 · mezcla de marcas en una red', () => {
  it('cada enlace toma el mayor costo de sus extremos', () => {
    const r = applyVendorCosts(devices, links, 'stp');
    const byId = Object.fromEntries(r.details.map((d) => [d.linkId, d]));
    expect(byId.l1.cost).toBe(20_000); // Cisco 4 vs TP-Link 20000
    expect(byId.l2.cost).toBe(200_000); // TP-Link 200000 vs Cisco 19
    expect(byId.l3.cost).toBe(4); // Cisco vs Cisco
  });

  it('avisa que usó datos pendientes solo cuando interviene TP-Link', () => {
    const r = applyVendorCosts(devices, links, 'stp');
    const byId = Object.fromEntries(r.details.map((d) => [d.linkId, d]));
    expect(byId.l1.usedPending).toBe(true);
    expect(byId.l3.usedPending).toBe(false);
    expect(r.usedPendingData).toBe(true);
  });

  it('la misma topología con todo Cisco da costos distintos que mezclada', () => {
    const allCisco = devices.map((d) => ({ ...d, model: 'cisco-catalyst-2960x-24ts-l' }));
    const mixed = applyVendorCosts(devices, links, 'stp').links.map((l) => l.cost);
    const cisco = applyVendorCosts(allCisco, links, 'stp').links.map((l) => l.cost);
    expect(cisco).toEqual([4, 19, 4]);
    expect(mixed).not.toEqual(cisco);
  });

  it('no modifica la lista original de enlaces', () => {
    applyVendorCosts(devices, links, 'stp');
    expect(links.every((l) => l.cost === 1)).toBe(true);
  });
});
