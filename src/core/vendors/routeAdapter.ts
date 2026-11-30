// src/core/vendors/routeAdapter.ts
// Convierte el ruteo calculado (Dijkstra / Bellman-Ford) en las filas de `show ip route`.
//
// El modelo no tiene direcciones IP, así que se asignan de forma determinista:
// el enlace nº k (en el orden de network.links) usa la red 10.<k/254>.<k%254+1>.0/24;
// el extremo `source` recibe .1 y el extremo `target` recibe .2.
// Solo participan enlaces entre routers (en capa 3 los switches no ruteán).
import type { RoutingData } from '../model/algorithmResult';
import { interfaceName } from './ciscoConfig';
import { adminDistance, resolveProfile, type DeviceLike, type LinkLike } from './effects';
import type { RouteEntry } from './terminal';

export type RouteDevice = DeviceLike & { status: 'up' | 'down' };
export type RouteLink = LinkLike & { status: 'up' | 'down' };
export type RoutingAlgorithm = 'dijkstra' | 'bellmanFord';

export interface LinkSubnet {
  prefix: string;
  maskBits: number;
  sourceAddress: string;
  targetAddress: string;
}

/** Subred del enlace que ocupa la posición `index` en network.links. */
export function linkSubnet(index: number): LinkSubnet {
  const base = `10.${Math.floor(index / 254)}.${(index % 254) + 1}`;
  return { prefix: `${base}.0`, maskBits: 24, sourceAddress: `${base}.1`, targetAddress: `${base}.2` };
}

/** Primer router después del origen en el camino hacia `target` (null si no hay camino). */
function firstHopToward(routing: RoutingData, routerId: string, target: string): string | null {
  const seen = new Set<string>();
  let current = target;
  while (current !== routerId) {
    if (seen.has(current)) return null;
    seen.add(current);
    const pred = routing.predecessors[current];
    if (pred === null || pred === undefined) return null;
    if (pred === routerId) return current;
    current = pred;
  }
  return null;
}

/**
 * Filas de `show ip route` del router `routerId`.
 * - C: una por cada enlace activo conectado al router.
 * - O (Dijkstra) / R (Bellman-Ford): una por cada otra subred alcanzable.
 *   Métrica = distancia al extremo más cercano de la subred + costo del enlace.
 * Si `routing` no es del router pedido (o no hay), solo se devuelven las conectadas.
 */
export function buildRouteEntries(
  routerId: string,
  devices: RouteDevice[],
  links: RouteLink[],
  routing: RoutingData | undefined,
  algorithm: RoutingAlgorithm = 'dijkstra',
): RouteEntry[] {
  const router = devices.find((d) => d.id === routerId);
  if (!router || router.kind !== 'router' || router.status !== 'up') return [];

  const upRouters = new Set(devices.filter((d) => d.kind === 'router' && d.status === 'up').map((d) => d.id));
  const subnets = new Map(links.map((l, idx) => [l.id, linkSubnet(idx)]));
  const usable = (l: RouteLink) => l.status === 'up' && upRouters.has(l.source) && upRouters.has(l.target);

  // Nombre de interfaz = posición entre TODOS los enlaces del router (igual que la configuración generada).
  const incident = links.filter((l) => l.source === routerId || l.target === routerId);
  const ifaceOf = (l: RouteLink): string =>
    interfaceName('router', l.speedMbps ?? 1000, incident.findIndex((x) => x.id === l.id));
  const addressOn = (l: RouteLink, deviceId: string): string => {
    const s = subnets.get(l.id)!;
    return l.source === deviceId ? s.sourceAddress : s.targetAddress;
  };

  const code = algorithm === 'dijkstra' ? 'O' : 'R';
  const ad = adminDistance(resolveProfile(router), algorithm === 'dijkstra' ? 'ospf' : 'rip').value;
  const routes: RouteEntry[] = [];

  // Conectadas
  for (const l of incident) {
    if (!usable(l)) continue;
    const s = subnets.get(l.id)!;
    routes.push({ code: 'C', prefix: s.prefix, maskBits: s.maskBits, interfaceName: ifaceOf(l) });
  }

  if (!routing || routing.sourceId !== routerId) return routes;

  // Aprendidas
  for (const l of links) {
    if (!usable(l) || l.source === routerId || l.target === routerId) continue;

    let best: { metric: number; endpoint: string } | null = null;
    for (const endpoint of [l.source, l.target]) {
      const dist = routing.distances[endpoint];
      if (dist === null || dist === undefined) continue;
      const metric = dist + l.cost;
      if (best === null || metric < best.metric || (metric === best.metric && endpoint < best.endpoint)) {
        best = { metric, endpoint };
      }
    }
    if (best === null) continue;

    const hop = firstHopToward(routing, routerId, best.endpoint);
    if (hop === null) continue;
    const viaLink = links
      .filter((x) => usable(x) && ((x.source === routerId && x.target === hop) || (x.target === routerId && x.source === hop)))
      .sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id))[0];
    if (!viaLink) continue;

    const s = subnets.get(l.id)!;
    routes.push({
      code,
      prefix: s.prefix,
      maskBits: s.maskBits,
      nextHop: addressOn(viaLink, hop),
      interfaceName: ifaceOf(viaLink),
      ad,
      metric: best.metric,
    });
  }
  return routes;
}
