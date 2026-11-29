import type { Device, DeviceKind, Link, Network } from "../model/network";
import { deviceIdPrefix } from "../model/networkOps";
import { layoutNetwork } from "../utils/layout";
import { createRng } from "./randomNetwork";

export type TopologyPattern = "star" | "tree" | "ring" | "partialMesh" | "campus" | "spineLeaf";
export type RedundancyLevel = 0 | 1 | 2 | 3;
export type CostMode = "speed" | "random";

export interface TopologyOptions {
  routers: number;
  switches: number;
  pcs: number;
  servers: number;
  accessPoints: number;
  pattern: TopologyPattern;
  redundancy: RedundancyLevel;
  portsPerSwitch: number;
  costMode: CostMode;
  seed: number;
}

export const DEFAULT_TOPOLOGY_OPTIONS: TopologyOptions = {
  routers: 2,
  switches: 4,
  pcs: 8,
  servers: 2,
  accessPoints: 2,
  pattern: "campus",
  redundancy: 1,
  portsPerSwitch: 24,
  costMode: "speed",
  seed: 1,
};

export const TOPOLOGY_LIMITS = {
  maxDevices: 200,
  minPorts: 4,
  maxPorts: 64,
  maxSeed: 4_294_967_295,
} as const;

export const PATTERN_LABELS: Record<TopologyPattern, string> = {
  star: "Estrella",
  tree: "Árbol",
  ring: "Anillo",
  partialMesh: "Malla parcial",
  campus: "Campus (núcleo / distribución / acceso)",
  spineLeaf: "Data center (spine-leaf)",
};

export const PATTERN_HINTS: Record<TopologyPattern, string> = {
  star: "Todos los equipos de red se conectan a uno central. Sin ciclos.",
  tree: "Cada equipo cuelga de uno superior (hasta 3 hijos). Sin ciclos.",
  ring: "Los equipos de red forman un círculo: un ciclo.",
  partialMesh: "Un árbol aleatorio con enlaces extra: varios ciclos.",
  campus: "Núcleo, distribución y acceso. Cada switch sube por dos enlaces distintos: genera ciclos a propósito.",
  spineLeaf: "Cada switch «leaf» se conecta a todos los «spine» (los routers; si no hay, los primeros switches). Los servidores van en los leaf.",
};

export const REDUNDANCY_LABELS: Record<RedundancyLevel, string> = {
  0: "Ninguna",
  1: "Baja",
  2: "Media",
  3: "Alta",
};

const REDUNDANCY_FACTOR: Record<RedundancyLevel, number> = { 0: 0, 1: 0.25, 2: 0.5, 3: 1 };

export const LINK_SPEEDS = [10, 100, 1000, 10000] as const;
const REFERENCE_BANDWIDTH_MBPS = 10_000;

export function speedToCost(speedMbps: number): number {
  if (!Number.isFinite(speedMbps) || speedMbps <= 0) {
    throw new RangeError("La velocidad debe ser un número mayor que 0");
  }
  return Math.max(1, Math.round(REFERENCE_BANDWIDTH_MBPS / speedMbps));
}

const SPEED = {
  coreLink: 10_000,
  uplink: 1_000,
  backupUplink: 100,
  backbone: 1_000,
  server: 10_000,
  endpoint: 1_000,
} as const;

export type TopologyField =
  | "routers"
  | "switches"
  | "pcs"
  | "servers"
  | "accessPoints"
  | "portsPerSwitch"
  | "seed"
  | "pattern"
  | "redundancy"
  | "total";

export type TopologyFieldErrors = Partial<Record<TopologyField, string>>;

export class TopologyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopologyError";
  }
}

const COUNT_FIELDS: { key: "routers" | "switches" | "pcs" | "servers" | "accessPoints"; label: string }[] = [
  { key: "routers", label: "Routers" },
  { key: "switches", label: "Switches" },
  { key: "pcs", label: "PCs" },
  { key: "servers", label: "Servidores" },
  { key: "accessPoints", label: "Puntos de acceso" },
];

export function validateTopologyOptions(options: TopologyOptions): TopologyFieldErrors {
  const errors: TopologyFieldErrors = {};

  for (const { key, label } of COUNT_FIELDS) {
    const value = options[key];
    if (!Number.isInteger(value)) {
      errors[key] = `${label}: escribe un número entero.`;
    } else if (value < 0) {
      errors[key] = `${label}: no puede ser negativo.`;
    } else if (value > TOPOLOGY_LIMITS.maxDevices) {
      errors[key] = `${label}: el máximo es ${TOPOLOGY_LIMITS.maxDevices}.`;
    }
  }

  if (
    !Number.isInteger(options.portsPerSwitch) ||
    options.portsPerSwitch < TOPOLOGY_LIMITS.minPorts ||
    options.portsPerSwitch > TOPOLOGY_LIMITS.maxPorts
  ) {
    errors.portsPerSwitch = `Puertos por switch: un entero entre ${TOPOLOGY_LIMITS.minPorts} y ${TOPOLOGY_LIMITS.maxPorts}.`;
  }

  if (!Number.isInteger(options.seed) || options.seed < 0 || options.seed > TOPOLOGY_LIMITS.maxSeed) {
    errors.seed = "Semilla: un entero entre 0 y 4294967295.";
  }

  if (!(options.pattern in PATTERN_LABELS)) errors.pattern = "Elige un patrón válido.";
  if (![0, 1, 2, 3].includes(options.redundancy)) errors.redundancy = "Elige un nivel de redundancia válido.";

  if (COUNT_FIELDS.some(({ key }) => errors[key] !== undefined)) return errors;

  const backbone = options.routers + options.switches;
  const endpoints = options.pcs + options.servers + options.accessPoints;
  const total = backbone + endpoints;

  if (total === 0) {
    errors.total = "Agrega al menos un dispositivo.";
  } else if (total > TOPOLOGY_LIMITS.maxDevices) {
    errors.total = `Son ${total} dispositivos y el máximo es ${TOPOLOGY_LIMITS.maxDevices}: el lienzo se pondría muy lento.`;
  } else if (backbone === 0) {
    errors.total = "Hace falta al menos un router o un switch para conectar los equipos.";
  } else if ((options.pattern === "campus" || options.pattern === "spineLeaf") && backbone < 3) {
    errors.pattern = `El patrón ${options.pattern === "campus" ? "campus" : "spine-leaf"} necesita al menos 3 equipos de red (routers + switches).`;
  } else if (options.pattern === "spineLeaf" && options.routers === 0 && options.switches < 3) {
    errors.pattern = "Spine-leaf sin routers necesita al menos 3 switches (2 spine y 1 leaf).";
  }

  if (
    errors.total === undefined &&
    errors.portsPerSwitch === undefined &&
    options.switches > 0 &&
    endpoints > options.switches * options.portsPerSwitch
  ) {
    errors.portsPerSwitch =
      `Con ${options.switches} switches de ${options.portsPerSwitch} puertos caben como máximo ` +
      `${options.switches * options.portsPerSwitch} equipos finales y hay ${endpoints}.`;
  }

  return errors;
}

export function getTopologyWarnings(options: TopologyOptions): string[] {
  if (Object.keys(validateTopologyOptions(options)).length > 0) return [];
  const warnings: string[] = [];
  const endpoints = options.pcs + options.servers + options.accessPoints;
  const total = options.routers + options.switches + endpoints;

  if (total > 100) {
    warnings.push(`Son ${total} dispositivos: el lienzo puede ir lento y se verá muy pequeño.`);
  }
  if (options.routers === 0) {
    warnings.push("Sin routers no podrás usar la capa 3 (enrutamiento).");
  } else if (options.routers === 1) {
    warnings.push("Con un solo router la capa 3 no tiene rutas que comparar.");
  }
  if ((options.pattern === "star" || options.pattern === "tree") && options.redundancy === 0) {
    warnings.push("Esta red no tendrá ciclos: Prim y Kruskal darán el mismo árbol porque no hay bucles que prevenir.");
  }
  if (options.switches > 0 && endpoints > 0.8 * options.switches * options.portsPerSwitch) {
    warnings.push("Casi no sobrarán puertos en los switches: la redundancia quedará limitada o la red podría no caber.");
  }
  return warnings;
}

export interface TopologyTemplate {
  id: string;
  label: string;
  description: string;
  options: TopologyOptions;
}

export const TOPOLOGY_TEMPLATES: readonly TopologyTemplate[] = [
  {
    id: "small-office",
    label: "Oficina pequeña",
    description: "1 router, 2 switches, 10 PCs, 1 servidor y 2 puntos de acceso, sin redundancia.",
    options: {
      routers: 1,
      switches: 2,
      pcs: 10,
      servers: 1,
      accessPoints: 2,
      pattern: "star",
      redundancy: 0,
      portsPerSwitch: 24,
      costMode: "speed",
      seed: 1,
    },
  },
  {
    id: "campus",
    label: "Campus",
    description: "2 routers de núcleo, 8 switches (distribución y acceso) y 50 equipos finales con doble enlace de subida.",
    options: {
      routers: 2,
      switches: 8,
      pcs: 40,
      servers: 4,
      accessPoints: 6,
      pattern: "campus",
      redundancy: 1,
      portsPerSwitch: 24,
      costMode: "speed",
      seed: 1,
    },
  },
  {
    id: "data-center",
    label: "Data center",
    description: "4 spine, 8 leaf y 24 servidores: cada leaf se conecta a todos los spine.",
    options: {
      routers: 4,
      switches: 8,
      pcs: 0,
      servers: 24,
      accessPoints: 0,
      pattern: "spineLeaf",
      redundancy: 0,
      portsPerSwitch: 32,
      costMode: "speed",
      seed: 1,
    },
  },
];

export interface TopologyStats {
  devices: number;
  links: number;
  extraLinks: number;
  cycles: number;
  freePorts: number;
}

export interface GeneratedTopology {
  network: Network;
  stats: TopologyStats;
}

interface Node {
  device: Device;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function generateTopology(options: TopologyOptions): GeneratedTopology {
  const problems = validateTopologyOptions(options);
  const first = Object.values(problems)[0];
  if (first !== undefined) throw new TopologyError(first);

  const rng = createRng(options.seed);
  const costRng = createRng((options.seed ^ 0x9e3779b9) >>> 0);
  const randomInt = (r: () => number, min: number, max: number) => min + Math.floor(r() * (max - min + 1));

  const nodes = new Map<string, Node>();
  const links: Link[] = [];
  const linked = new Set<string>();
  const degree = new Map<string, number>();

  const create = (kind: DeviceKind, n: number): Node => {
    const prefix = deviceIdPrefix(kind);
    const device: Device = {
      id: `${prefix}${n}`,
      kind,
      label: kind === "switch" ? `SW${n}` : `${prefix}${n}`,
      position: { x: 0, y: 0 },
      status: "up",
    };
    const node: Node = { device };
    nodes.set(device.id, node);
    degree.set(device.id, 0);
    return node;
  };

  const portLimit = (id: string): number =>
    nodes.get(id)?.device.kind === "switch" ? options.portsPerSwitch : Infinity;

  const nameOf = (id: string) => nodes.get(id)?.device.label ?? id;

  const portsError = (id: string) =>
    new TopologyError(
      `${nameOf(id)} necesitaría más de ${options.portsPerSwitch} puertos con el patrón «${PATTERN_LABELS[options.pattern]}». ` +
        `Sube los puertos por switch, agrega switches o usa otro patrón.`
    );

  const costOf = (speedMbps: number) =>
    options.costMode === "speed" ? speedToCost(speedMbps) : randomInt(costRng, 1, 10);

  const addLink = (a: string, b: string, speedMbps: number) => {
    links.push({ id: `e${links.length + 1}`, source: a, target: b, cost: costOf(speedMbps), status: "up" });
    linked.add(pairKey(a, b));
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  };

  const connect = (a: string, b: string, speedMbps: number): void => {
    if (a === b || linked.has(pairKey(a, b))) return;
    for (const id of [a, b]) {
      if ((degree.get(id) ?? 0) + 1 > portLimit(id)) throw portsError(id);
    }
    addLink(a, b, speedMbps);
  };

  const routerNodes: Node[] = [];
  const switchNodes: Node[] = [];
  for (let i = 1; i <= options.routers; i++) routerNodes.push(create("router", i));
  for (let i = 1; i <= options.switches; i++) switchNodes.push(create("switch", i));
  const backbone: Node[] = [...routerNodes, ...switchNodes];
  const ids = backbone.map((n) => n.device.id);
  const m = ids.length;

  let accessIds: string[] = switchNodes.map((n) => n.device.id);

  switch (options.pattern) {
    case "star": {
      for (let i = 1; i < m; i++) connect(ids[0], ids[i], SPEED.backbone);
      break;
    }
    case "tree": {
      for (let i = 1; i < m; i++) connect(ids[Math.floor((i - 1) / 3)], ids[i], SPEED.backbone);
      break;
    }
    case "ring": {
      for (let i = 0; i + 1 < m; i++) connect(ids[i], ids[i + 1], SPEED.backbone);
      if (m >= 3) connect(ids[m - 1], ids[0], SPEED.backbone);
      break;
    }
    case "partialMesh": {
      for (let i = 1; i < m; i++) {
        const free = (j: number) => (degree.get(ids[j]) ?? 0) < portLimit(ids[j]);
        let parent = randomInt(rng, 0, i - 1);
        for (let tries = 0; tries < 20 && !free(parent); tries++) parent = randomInt(rng, 0, i - 1);
        if (!free(parent)) {
          const any = Array.from({ length: i }, (_, j) => j).find(free);
          if (any === undefined) throw portsError(ids[parent]);
          parent = any;
        }
        connect(ids[parent], ids[i], SPEED.backbone);
      }
      break;
    }
    case "campus": {
      const coreIds: string[] = routerNodes.map((n) => n.device.id);
      let rest = switchNodes;
      if (coreIds.length === 0) {
        const coreCount = options.switches >= 6 ? 2 : 1;
        for (const n of switchNodes.slice(0, coreCount)) coreIds.push(n.device.id);
        rest = switchNodes.slice(coreCount);
      }
      const distCount = rest.length === 0 ? 0 : Math.max(1, Math.round(rest.length / 4));
      const dist = rest.slice(0, distCount);
      const access = rest.slice(distCount);

      for (let i = 0; i + 1 < coreIds.length; i++) connect(coreIds[i], coreIds[i + 1], SPEED.coreLink);
      if (coreIds.length >= 3) connect(coreIds[coreIds.length - 1], coreIds[0], SPEED.coreLink);

      dist.forEach((n, j) => {
        connect(n.device.id, coreIds[j % coreIds.length], SPEED.uplink);
        if (coreIds.length >= 2) connect(n.device.id, coreIds[(j + 1) % coreIds.length], SPEED.uplink);
      });

      access.forEach((n, i) => {
        connect(n.device.id, dist[i % dist.length].device.id, SPEED.uplink);
        if (dist.length >= 2) connect(n.device.id, dist[(i + 1) % dist.length].device.id, SPEED.backupUplink);
      });

      accessIds = (access.length > 0 ? access : dist).map((n) => n.device.id);
      break;
    }
    case "spineLeaf": {
      const spineIds = routerNodes.map((n) => n.device.id);
      let leaves = switchNodes;
      if (spineIds.length === 0) {
        const spineCount = Math.min(2, options.switches - 1);
        for (const n of switchNodes.slice(0, spineCount)) spineIds.push(n.device.id);
        leaves = switchNodes.slice(spineCount);
      }
      for (const leaf of leaves) {
        for (const spine of spineIds) connect(leaf.device.id, spine, SPEED.coreLink);
      }
      accessIds = leaves.map((n) => n.device.id);
      break;
    }
  }

  const endpointCount = options.pcs + options.servers + options.accessPoints;
  const hostIds = accessIds.length > 0 ? accessIds : ids.filter((id) => nodes.get(id)?.device.kind === "router");
  const hostsAreLimited = accessIds.length > 0;
  const hostSet = new Set(hostIds);

  const hostCapacity = (): number =>
    hostsAreLimited ? hostIds.reduce((sum, id) => sum + (portLimit(id) - (degree.get(id) ?? 0)), 0) : Infinity;

  const candidates: [string, string][] = [];
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) if (!linked.has(pairKey(ids[i], ids[j]))) candidates.push([ids[i], ids[j]]);
  }
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = randomInt(rng, 0, i);
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  let nextCandidate = 0;
  let extraLinks = 0;

  const addExtraLinks = (count: number): void => {
    let added = 0;
    while (added < count && nextCandidate < candidates.length) {
      const [a, b] = candidates[nextCandidate++];
      if (linked.has(pairKey(a, b))) continue;
      if ((degree.get(a) ?? 0) + 1 > portLimit(a) || (degree.get(b) ?? 0) + 1 > portLimit(b)) continue;
      const used = (hostSet.has(a) ? 1 : 0) + (hostSet.has(b) ? 1 : 0);
      if (hostCapacity() - used < endpointCount) continue;
      addLink(a, b, SPEED.backbone);
      added++;
      extraLinks++;
    }
  };

  if (options.pattern === "partialMesh") addExtraLinks(Math.floor(m / 2));
  if (options.pattern === "campus" && m >= 3 && links.length === m - 1) addExtraLinks(1); // el campus siempre tiene un ciclo
  const redundancyExtra = Math.ceil(m * REDUNDANCY_FACTOR[options.redundancy]);
  addExtraLinks(redundancyExtra);

  const counts: [DeviceKind, number][] = [
    ["server", options.servers],
    ["accessPoint", options.accessPoints],
    ["pc", options.pcs],
  ];
  const created: Node[] = [];
  for (const [kind, count] of counts) {
    for (let i = 1; i <= count; i++) {
      created.push(create(kind, i));
    }
  }

  if (created.length > 0) {
    if (hostIds.length === 0) throw new TopologyError("No hay a dónde conectar los equipos finales.");
    if (hostCapacity() < created.length) {
      throw new TopologyError(
        `No caben ${created.length} equipos finales: faltan ${created.length - hostCapacity()} puertos en los switches. ` +
          `Sube los puertos por switch, agrega switches o baja la redundancia.`
      );
    }
    let cursor = 0;
    for (const node of created) {
      let host: string | undefined;
      for (let step = 0; step < hostIds.length; step++) {
        const candidate = hostIds[(cursor + step) % hostIds.length];
        if ((degree.get(candidate) ?? 0) < portLimit(candidate)) {
          host = candidate;
          cursor = (cursor + step + 1) % hostIds.length;
          break;
        }
      }
      if (host === undefined) throw new TopologyError("Los switches se quedaron sin puertos libres."); // no debería pasar
      const speed = node.device.kind === "server" ? SPEED.server : SPEED.endpoint;
      addLink(host, node.device.id, speed);
    }
  }

  const devices = [...nodes.values()]
    .map((n) => n.device)
    .sort((a, b) => deviceRank(a) - deviceRank(b) || naturalCompare(a.id, b.id));

  const freePorts = switchNodes.reduce((s, n) => s + (options.portsPerSwitch - (degree.get(n.device.id) ?? 0)), 0);
  const network: Network = layoutNetwork({
    name: `Red generada (${PATTERN_LABELS[options.pattern].split(" (")[0]}, semilla ${options.seed})`,
    devices,
    links,
  });

  return {
    network,
    stats: {
      devices: devices.length,
      links: links.length,
      extraLinks,
      cycles: links.length - devices.length + 1,
      freePorts,
    },
  };
}

const KIND_RANK: Record<DeviceKind, number> = { router: 0, switch: 1, server: 2, accessPoint: 3, pc: 4 };
const deviceRank = (d: Device) => KIND_RANK[d.kind];
const naturalCompare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
