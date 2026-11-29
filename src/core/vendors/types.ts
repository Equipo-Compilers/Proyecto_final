export type VerificationStatus = 'verified' | 'reference' | 'pending';

export interface Sourced<T> {
  value: T;
  status: VerificationStatus;
  source: string;
  note?: string;
}

export type VendorId = 'generic' | 'cisco' | 'tplink';
export type ProfileKind = 'switch' | 'router';

export type StpProtocol = 'stp' | 'rstp' | 'mstp' | 'pvst' | 'rpvst';
export type StpCostMethod = 'short' | 'long';
export type RoutingProtocol = 'static' | 'rip' | 'ospf' | 'eigrp' | 'bgp';
export type AdminDistanceKey = RoutingProtocol | 'connected';

export interface PortGroup {
  count: number;
  speedMbps: number;
  medium: 'rj45' | 'sfp' | 'sfp+';
}

export interface VendorProfile {
  id: string;
  vendor: VendorId;
  model: string;
  family: string;
  kind: ProfileKind;
  stp: {
    protocols: Sourced<StpProtocol[]>;
    defaultPriority: Sourced<number>;
    costMethod: Sourced<StpCostMethod>;
  };
  routing: {
    protocols: Sourced<RoutingProtocol[]>;
    adminDistance: Sourced<Partial<Record<AdminDistanceKey, number>>>;
    ospfReferenceMbps: Sourced<number>;
  };
  ports: Sourced<PortGroup[]>;
  configDialect: 'cisco-ios' | 'tplink-web' | 'none';
}

export interface Resolved<T> {
  value: T;
  usedPending: boolean;
}
