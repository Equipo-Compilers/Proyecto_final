import type { AdminDistanceKey, StpCostMethod, VendorProfile } from './types';

export const IEEE_SOURCE = 'IEEE 802.1D-1998 (costos cortos) / 802.1D-2004 (costos largos)';
export const PROJECT_DOC = 'CONTEXTO_PROYECTO.md §10 (datos de referencia Cisco)';

export function shortStpCost(speedMbps: number): number {
  if (speedMbps <= 10) return 100;
  if (speedMbps <= 100) return 19;
  if (speedMbps <= 1000) return 4;
  return 2;
}

export function longStpCost(speedMbps: number): number {
  return Math.max(1, Math.floor(20_000_000 / speedMbps));
}

export function stpCostFor(method: StpCostMethod, speedMbps: number): number {
  return method === 'short' ? shortStpCost(speedMbps) : longStpCost(speedMbps);
}

export const CISCO_ADMIN_DISTANCE: Record<AdminDistanceKey, number> = {
  connected: 0,
  static: 1,
  eigrp: 90,
  ospf: 110,
  rip: 120,
  bgp: 20,
};

export const GENERIC_PROFILE_ID = 'generic-ieee';

export const GENERIC_PROFILE: VendorProfile = {
  id: GENERIC_PROFILE_ID,
  vendor: 'generic',
  model: 'Genérico (IEEE 802.1D)',
  family: 'Genérico',
  kind: 'switch',
  stp: {
    protocols: { value: ['stp', 'rstp'], status: 'reference', source: IEEE_SOURCE },
    defaultPriority: { value: 32768, status: 'reference', source: IEEE_SOURCE },
    costMethod: { value: 'short', status: 'reference', source: IEEE_SOURCE },
  },
  routing: {
    protocols: { value: ['static', 'rip', 'ospf'], status: 'reference', source: PROJECT_DOC },
    adminDistance: { value: CISCO_ADMIN_DISTANCE, status: 'reference', source: PROJECT_DOC },
    ospfReferenceMbps: { value: 100, status: 'reference', source: PROJECT_DOC },
  },
  ports: {
    value: [{ count: 24, speedMbps: 1000, medium: 'rj45' }],
    status: 'reference',
    source: 'Valor didáctico, no corresponde a un modelo real',
  },
  configDialect: 'none',
};
