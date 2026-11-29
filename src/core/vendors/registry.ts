import { CISCO_PROFILES } from './cisco';
import { GENERIC_PROFILE, GENERIC_PROFILE_ID } from './ieee';
import { TPLINK_PROFILES } from './tplink';
import type { ProfileKind, VendorId, VendorProfile } from './types';

export const ALL_PROFILES: VendorProfile[] = [GENERIC_PROFILE, ...CISCO_PROFILES, ...TPLINK_PROFILES];

const BY_ID = new Map(ALL_PROFILES.map((p) => [p.id, p]));

export const VENDOR_LABELS: Record<VendorId, string> = {
  generic: 'Genérico',
  cisco: 'Cisco',
  tplink: 'TP-Link',
};

export function getProfileById(id: string | undefined): VendorProfile | undefined {
  return id ? BY_ID.get(id) : undefined;
}

export function listVendors(): VendorId[] {
  return ['generic', 'cisco', 'tplink'];
}

export function listProfiles(vendor: VendorId, kind?: ProfileKind): VendorProfile[] {
  return ALL_PROFILES.filter((p) => p.vendor === vendor && (!kind || p.kind === kind));
}

export function pendingFields(profile: VendorProfile): string[] {
  const out: string[] = [];
  if (profile.stp.protocols.status === 'pending') out.push('Protocolos STP');
  if (profile.stp.defaultPriority.status === 'pending') out.push('Prioridad STP');
  if (profile.stp.costMethod.status === 'pending') out.push('Método de costo STP');
  if (profile.routing.protocols.status === 'pending') out.push('Protocolos de ruteo');
  if (profile.routing.adminDistance.status === 'pending') out.push('Distancia administrativa');
  if (profile.routing.ospfReferenceMbps.status === 'pending') out.push('Costo OSPF');
  if (profile.ports.status === 'pending') out.push('Puertos');
  return out;
}

export { GENERIC_PROFILE, GENERIC_PROFILE_ID };
