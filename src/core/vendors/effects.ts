import { CISCO_ADMIN_DISTANCE, GENERIC_PROFILE, stpCostFor } from './ieee';
import { getProfileById } from './registry';
import type { AdminDistanceKey, Resolved, VendorProfile } from './types';

export interface DeviceLike {
  id: string;
  kind: string;
  vendor?: string;
  model?: string;
  stpPriority?: number;
}

export interface LinkLike {
  id: string;
  source: string;
  target: string;
  cost: number;
  speedMbps?: number;
}

export type CostMetric = 'stp' | 'ospf';

export function resolveProfile(device: Pick<DeviceLike, 'model'>): VendorProfile {
  return getProfileById(device.model) ?? GENERIC_PROFILE;
}

const pending = (status: string): boolean => status === 'pending';

export function stpPortCost(profile: VendorProfile, speedMbps: number): Resolved<number> {
  const m = profile.stp.costMethod;
  return { value: stpCostFor(m.value, speedMbps), usedPending: pending(m.status) };
}

export function bridgePriority(device: DeviceLike): Resolved<number> {
  if (device.stpPriority !== undefined) return { value: device.stpPriority, usedPending: false };
  const p = resolveProfile(device).stp.defaultPriority;
  return { value: p.value, usedPending: pending(p.status) };
}

export function isValidBridgePriority(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 61440 && value % 4096 === 0;
}

export function adminDistance(profile: VendorProfile, key: AdminDistanceKey): Resolved<number> {
  const field = profile.routing.adminDistance;
  const own = field.value[key];
  if (own !== undefined) return { value: own, usedPending: pending(field.status) };
  return { value: CISCO_ADMIN_DISTANCE[key], usedPending: true };
}

export function ospfInterfaceCost(profile: VendorProfile, speedMbps: number): Resolved<number> | null {
  if (!profile.routing.protocols.value.includes('ospf') && profile.vendor !== 'generic') return null;
  const ref = profile.routing.ospfReferenceMbps;
  return {
    value: Math.max(1, Math.floor(ref.value / speedMbps)),
    usedPending: pending(ref.status) || pending(profile.routing.protocols.status),
  };
}

export interface LinkCostDetail {
  linkId: string;
  metric: CostMetric;
  sourceEnd: number | null;
  targetEnd: number | null;
  cost: number;
  usedPending: boolean;
}

export interface VendorCostResult<L extends LinkLike> {
  links: L[];
  details: LinkCostDetail[];
  usedPendingData: boolean;
}

export function applyVendorCosts<D extends DeviceLike, L extends LinkLike>(
  devices: D[],
  links: L[],
  metric: CostMetric,
): VendorCostResult<L> {
  const byId = new Map(devices.map((d) => [d.id, d]));

  const endCost = (device: D | undefined, speed: number): Resolved<number> | null => {
    if (!device) return null;
    const profile = resolveProfile(device);
    if (metric === 'stp') return device.kind === 'switch' ? stpPortCost(profile, speed) : null;
    if (device.kind !== 'router' && device.kind !== 'switch') return null;
    return ospfInterfaceCost(profile, speed);
  };

  const details: LinkCostDetail[] = [];
  const out = links.map((link) => {
    if (link.speedMbps === undefined) return link;
    const a = endCost(byId.get(link.source), link.speedMbps);
    const b = endCost(byId.get(link.target), link.speedMbps);
    const values = [a, b].filter((x): x is Resolved<number> => x !== null);
    if (values.length === 0) return link;
    const cost = Math.max(...values.map((v) => v.value));
    details.push({
      linkId: link.id,
      metric,
      sourceEnd: a?.value ?? null,
      targetEnd: b?.value ?? null,
      cost,
      usedPending: values.some((v) => v.usedPending),
    });
    return { ...link, cost };
  });

  return { links: out, details, usedPendingData: details.some((d) => d.usedPending) };
}
