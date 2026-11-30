export type DeviceKind = "router" | "switch" | "pc" | "server" | "accessPoint";

export const DEVICE_KINDS: readonly DeviceKind[] = [
  "router",
  "switch",
  "pc",
  "server",
  "accessPoint",
];

export const DEVICE_KIND_LABELS: Record<DeviceKind, string> = {
  switch: "Switch",
  router: "Router",
  pc: "Computadora",
  server: "Servidor",
  accessPoint: "Punto de acceso",
};

export type ElementStatus = "up" | "down";

export interface Position {
  x: number;
  y: number;
}

export interface Device {
  id: string;
  kind: DeviceKind;
  label: string;
  position: Position;
  status: ElementStatus;
  vendor?: string;
  model?: string;
  stpPriority?: number;
  /** Formato AA:BB:CC:DD:EE:FF. Desempata la elección de Root Bridge. */
  macAddress?: string;
}

export interface Link {
  id: string;
  source: string;
  target: string;
  cost: number;
  status: ElementStatus;
  speedMbps?: number;
}

export interface Network {
  name: string;
  devices: Device[];
  links: Link[];
}

export function createEmptyNetwork(name = "Red nueva"): Network {
  return { name, devices: [], links: [] };
}
