import {
  bridgePriority,
  isValidBridgePriority,
  ospfInterfaceCost,
  resolveProfile,
  stpPortCost,
  type DeviceLike,
  type LinkLike,
} from './effects';

export type CiscoStpMode = 'pvst' | 'rapid-pvst' | 'mst';

export interface CiscoInterfaceInput {
  name: string;
  description?: string;
  stpCost?: number;
  ospfCost?: number;
}

export interface CiscoConfigInput {
  hostname: string;
  stp?: { mode: CiscoStpMode; priority: number; vlan: number; longPathCost: boolean };
  interfaces: CiscoInterfaceInput[];
  ospf?: { processId: number; routerId?: string; networks: { network: string; wildcard: string; area: number }[] };
  staticRoutes?: { network: string; mask: string; nextHop: string }[];
}

export function interfaceName(kind: string, speedMbps: number, index: number): string {
  const type = speedMbps >= 10000 ? 'TenGigabitEthernet' : speedMbps >= 1000 ? 'GigabitEthernet' : 'FastEthernet';
  return kind === 'router' ? `${type}0/0/${index}` : `${type}0/${index + 1}`;
}

const cleanHost = (s: string): string => s.replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'Device';

export function generateCiscoConfig(input: CiscoConfigInput): string {
  const out: string[] = [`hostname ${cleanHost(input.hostname)}`, '!'];

  if (input.stp) {
    const { mode, priority, vlan, longPathCost } = input.stp;
    if (!isValidBridgePriority(priority)) {
      throw new RangeError(`Prioridad STP inválida (${priority}): debe ser múltiplo de 4096 entre 0 y 61440.`);
    }
    out.push(`spanning-tree mode ${mode}`);
    if (longPathCost) out.push('spanning-tree pathcost method long');
    out.push(mode === 'mst' ? `spanning-tree mst 0 priority ${priority}` : `spanning-tree vlan ${vlan} priority ${priority}`);
    out.push('!');
  }

  for (const i of input.interfaces) {
    out.push(`interface ${i.name}`);
    if (i.description) out.push(` description ${i.description}`);
    if (i.stpCost !== undefined) out.push(` spanning-tree cost ${i.stpCost}`);
    if (i.ospfCost !== undefined) out.push(` ip ospf cost ${i.ospfCost}`);
    out.push('!');
  }

  if (input.ospf) {
    out.push(`router ospf ${input.ospf.processId}`);
    if (input.ospf.routerId) out.push(` router-id ${input.ospf.routerId}`);
    for (const n of input.ospf.networks) out.push(` network ${n.network} ${n.wildcard} area ${n.area}`);
    out.push('!');
  }

  for (const r of input.staticRoutes ?? []) out.push(`ip route ${r.network} ${r.mask} ${r.nextHop}`);
  if (input.staticRoutes?.length) out.push('!');

  out.push('end');
  return out.join('\n');
}

export interface BuildCiscoOptions {
  stpMode?: CiscoStpMode;
  vlan?: number;
  explicitCosts?: boolean;
  ospf?: CiscoConfigInput['ospf'];
}

type NamedDevice = DeviceLike & { label?: string };

export function buildCiscoInput<D extends NamedDevice, L extends LinkLike>(
  device: D,
  devices: D[],
  links: L[],
  opts: BuildCiscoOptions = {},
): CiscoConfigInput | null {
  const profile = resolveProfile(device);
  if (profile.configDialect !== 'cisco-ios') return null;

  const explicit = opts.explicitCosts ?? true;
  const byId = new Map(devices.map((d) => [d.id, d]));
  const mine = links.filter((l) => l.source === device.id || l.target === device.id);

  const interfaces: CiscoInterfaceInput[] = mine.map((l, idx) => {
    const speed = l.speedMbps ?? 1000;
    const neighbor = byId.get(l.source === device.id ? l.target : l.source);
    const iface: CiscoInterfaceInput = {
      name: interfaceName(device.kind, speed, idx),
      description: `Enlace a ${neighbor?.label ?? neighbor?.id ?? 'desconocido'}`,
    };
    if (explicit && l.speedMbps !== undefined) {
      if (device.kind === 'switch') iface.stpCost = stpPortCost(profile, l.speedMbps).value;
      const ospf = device.kind === 'router' ? ospfInterfaceCost(profile, l.speedMbps) : null;
      if (ospf) iface.ospfCost = ospf.value;
    }
    return iface;
  });

  const protos = profile.stp.protocols.value;
  const mode: CiscoStpMode = opts.stpMode ?? (protos.includes('rpvst') ? 'rapid-pvst' : protos.includes('mstp') ? 'mst' : 'pvst');

  return {
    hostname: device.label ?? device.id,
    stp:
      device.kind === 'switch'
        ? {
            mode,
            priority: bridgePriority(device).value,
            vlan: opts.vlan ?? 1,
            longPathCost: profile.stp.costMethod.value === 'long',
          }
        : undefined,
    interfaces,
    ospf: device.kind === 'router' ? opts.ospf : undefined,
  };
}
