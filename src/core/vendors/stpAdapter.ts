// src/core/vendors/stpAdapter.ts
// Puente entre la red del simulador y el STP:
//  - buildStpInputs : arma la entrada de computeStpTopology usando el perfil de cada switch
//                     (costo de puerto por marca/velocidad y prioridad por defecto del perfil).
//  - buildStpView   : convierte stpSimulation en el StpView que lee la mini-terminal.
//  - effectiveMac   : MAC efectiva de un switch (misma regla en store y panel).
import { normalizeMacAddress, type StpSimulationResult } from '../algorithms/stp';
import { interfaceName } from './ciscoConfig';
import { applyVendorCosts, bridgePriority, resolveProfile, type DeviceLike, type LinkLike } from './effects';
import type { StpPortView, StpView } from './terminal';

export type StpAdapterDevice = DeviceLike & {
  label: string;
  status: 'up' | 'down';
  macAddress?: string;
};
export type StpAdapterLink = LinkLike & { status: 'up' | 'down' };

/**
 * MAC efectiva de un switch: la suya si la tiene; si no, una determinista según su
 * posición entre TODOS los switches (estable aunque otro switch se apague).
 */
export function effectiveMac(devices: StpAdapterDevice[], deviceId: string | undefined): string {
  const switches = devices.filter((d) => d.kind === 'switch');
  const idx = switches.findIndex((d) => d.id === deviceId);
  return normalizeMacAddress(idx >= 0 ? switches[idx].macAddress : undefined, Math.max(idx, 0) + 1);
}

export interface StpInputs {
  switches: { id: string; label: string; bridgePriority: number; macAddress: string }[];
  links: { id: string; source: string; target: string; customCost: number; enabled: boolean }[];
  /** true si algún costo o prioridad salió de un dato de fabricante sin verificar. */
  usedPendingData: boolean;
}

export function buildStpInputs(
  devices: StpAdapterDevice[],
  links: StpAdapterLink[],
  disabledLinkIds: string[] = [],
): StpInputs {
  const up = devices.filter((d) => d.kind === 'switch' && d.status === 'up');
  const upIds = new Set(up.map((d) => d.id));
  const disabled = new Set(disabledLinkIds);
  const relevant = links.filter((l) => upIds.has(l.source) && upIds.has(l.target));

  // Costo por marca solo en enlaces con velocidad; los demás conservan su costo manual.
  const costed = applyVendorCosts(devices, relevant, 'stp');
  const costById = new Map(costed.links.map((l) => [l.id, l.cost]));

  return {
    switches: up.map((sw) => ({
      id: sw.id,
      label: sw.label,
      bridgePriority: bridgePriority(sw).value,
      macAddress: effectiveMac(devices, sw.id),
    })),
    links: relevant.map((l) => ({
      id: l.id,
      source: l.source,
      target: l.target,
      customCost: costById.get(l.id) ?? l.cost,
      enabled: l.status === 'up' && !disabled.has(l.id),
    })),
    usedPendingData: costed.usedPendingData || up.some((sw) => bridgePriority(sw).usedPending),
  };
}

/** AA:BB:CC:DD:EE:FF → aabb.ccdd.eeff (formato de IOS) */
export function macToCisco(mac: string): string {
  const hex = mac.replace(/[:.-]/g, '').toLowerCase();
  return `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8, 12)}`;
}

const ROLE: Record<string, StpPortView['role'] | undefined> = {
  ROOT: 'root',
  DESIGNATED: 'designated',
  BLOCKED: 'alternate',
};
const STATE: Record<string, StpPortView['state'] | undefined> = {
  BLOCKING: 'blocking',
  LISTENING: 'listening',
  LEARNING: 'learning',
  FORWARDING: 'forwarding',
};

/**
 * Vista STP de un switch para `show spanning-tree`.
 * Los nombres de interfaz siguen el mismo orden que el generador de configuración
 * (enlaces del dispositivo en el orden de la red), así coinciden con la config mostrada.
 * Los puertos caídos no se listan, como en IOS.
 */
export function buildStpView(
  sim: StpSimulationResult,
  device: StpAdapterDevice,
  _devices: StpAdapterDevice[], // no se usa; se conserva para no cambiar las llamadas existentes
  links: StpAdapterLink[],
  vlan = 1,
): StpView | null {
  const me = sim.switches[device.id];
  if (!me) return null;
  const root = sim.switches[sim.rootBySwitch[device.id] ?? sim.rootSwitchId] ?? me;

  const protocols = resolveProfile(device).stp.protocols.value;
  const protocol: StpView['protocol'] = protocols.includes('rpvst') ? 'rpvst' : protocols[0] ?? 'stp';

  const mine = links.filter((l) => l.source === device.id || l.target === device.id);
  const ports: StpPortView[] = [];
  mine.forEach((l, idx) => {
    const pair = sim.portsByEdge[l.id];
    if (!pair) return;
    const port = pair.source.switchId === device.id ? pair.source : pair.target;
    const role = ROLE[port.role];
    const state = STATE[port.state];
    if (!role || !state) return; // DISABLED: no se lista
    ports.push({
      interfaceName: interfaceName('switch', l.speedMbps ?? 1000, idx),
      portNumber: idx + 1,
      role,
      state,
      cost: port.pathCost,
    });
  });

  return {
    vlan,
    protocol,
    rootBridge: { priority: root.bridgePriority, mac: macToCisco(root.macAddress) },
    bridge: { priority: me.bridgePriority, mac: macToCisco(me.macAddress) },
    rootCost: Number.isFinite(me.rootPathCost) ? me.rootPathCost : 0,
    ports,
  };
}
