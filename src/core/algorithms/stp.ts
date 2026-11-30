export type StpPortRole = 'ROOT' | 'DESIGNATED' | 'BLOCKED' | 'DISABLED';
export type StpPortState = 'BLOCKING' | 'LISTENING' | 'LEARNING' | 'FORWARDING' | 'DISABLED';

export interface StpSwitchInput {
  id: string;
  label: string;
  bridgePriority?: number; // Default 32768 (múltiplos de 4096: 0..61440)
  macAddress?: string;     // Formato AA:BB:CC:DD:EE:FF
}

export interface StpLinkInput {
  id: string;
  source: string;
  target: string;
  sourcePort?: string;
  targetPort?: string;
  bandwidthMbps?: number;  // 10, 100, 1000, 10000
  customCost?: number;     // Override manual opcional
  enabled?: boolean;       // Para simular caídas de enlace (#52)
}

export interface StpPortInfo {
  edgeId: string;
  switchId: string;
  neighborId: string;
  portName: string;
  role: StpPortRole;
  state: StpPortState;
  pathCost: number;
  stateElapsedSec: number;
  remainingToForwardSec: number;
}

export interface StpSwitchResult {
  switchId: string;
  label: string;
  bridgePriority: number;
  macAddress: string;
  bridgeId: string;
  isRoot: boolean;
  rootPathCost: number;
  rootPortEdgeId: string | null;
}

export interface StpTimersConfig {
  helloTime: number;    // Default: 2s
  forwardDelay: number; // Default: 15s
  maxAge: number;       // Default: 20s
}

export interface StpSimulationResult {
  rootBridgeId: string;
  /** Root Bridge global: el de menor Bridge ID de toda la red. */
  rootSwitchId: string;
  /** Un root por cada grupo de switches conectados entre sí (más de uno si la red está partida). */
  rootSwitchIds: string[];
  /** Para cada switch, el id del root de SU grupo. */
  rootBySwitch: Record<string, string>;
  /** Cantidad de grupos aislados (1 = red conectada). */
  partitionCount: number;
  switches: Record<string, StpSwitchResult>;
  portsByEdge: Record<string, { source: StpPortInfo; target: StpPortInfo }>;
  activeEdgeIds: string[];
  blockedEdgeIds: string[];
  totalActiveCost: number;
  clockSec: number;
  timers: StpTimersConfig;
  converged: boolean;
}

export interface StpLinkFailoverEstimate {
  linkId: string;
  sourceLabel: string;
  targetLabel: string;
  touchesRootBridge: boolean;
  previousRoles: string;
  stpConvergenceSec: number;
  rstpConvergenceSec: number;
  reason: string;
}

export const DEFAULT_STP_TIMERS: StpTimersConfig = {
  helloTime: 2,
  forwardDelay: 15,
  maxAge: 20,
};

/** #48 - Validación de prioridad IEEE 802.1D (múltiplos de 4096) */
export function normalizeBridgePriority(priority?: number): number {
  if (priority === undefined || Number.isNaN(priority)) return 32768;
  const clamped = Math.max(0, Math.min(61440, Math.round(priority / 4096) * 4096));
  return clamped;
}

/** #48 - Generación y normalización de MAC */
export function normalizeMacAddress(mac?: string, fallbackIndex = 1): string {
  if (mac && /^([0-9A-Fa-f]{2}[:-]){5}([0-9A-Fa-f]{2})$/.test(mac.trim())) {
    return mac.trim().replace(/-/g, ':').toUpperCase();
  }
  const hex = fallbackIndex.toString(16).padStart(6, '0').toUpperCase();
  return `00:1A:2B:${hex.slice(0, 2)}:${hex.slice(2, 4)}:${hex.slice(4, 6)}`;
}

/** #48/#49 - Comparador de Bridge ID: menor prioridad gana; empate -> menor MAC */
export function compareBridgeId(
  a: { bridgePriority: number; macAddress: string },
  b: { bridgePriority: number; macAddress: string }
): number {
  if (a.bridgePriority !== b.bridgePriority) {
    return a.bridgePriority - b.bridgePriority;
  }
  const macA = a.macAddress.replace(/:/g, '');
  const macB = b.macAddress.replace(/:/g, '');
  return macA.localeCompare(macB);
}

/** #51 - Costo estándar IEEE 802.1D según ancho de banda */
export function getStpPortCost(bandwidthMbps = 1000, customCost?: number): number {
  if (customCost !== undefined && customCost > 0) return customCost;
  if (bandwidthMbps >= 10000) return 2;   // 10 Gbps
  if (bandwidthMbps >= 1000) return 4;    // 1 Gbps
  if (bandwidthMbps >= 100) return 19;    // 100 Mbps (FastEthernet)
  return 100;                             // 10 Mbps (Ethernet)
}

/** #49, #50, #51 - Cálculo completo de topología STP */
export function computeStpTopology(
  rawSwitches: StpSwitchInput[],
  rawLinks: StpLinkInput[],
  timers: StpTimersConfig = DEFAULT_STP_TIMERS
): StpSimulationResult {
  if (rawSwitches.length === 0) {
    return {
      rootBridgeId: '',
      rootSwitchId: '',
      rootSwitchIds: [],
      rootBySwitch: {},
      partitionCount: 0,
      switches: {},
      portsByEdge: {},
      activeEdgeIds: [],
      blockedEdgeIds: [],
      totalActiveCost: 0,
      clockSec: 0,
      timers,
      converged: true,
    };
  }

  // 1. Normalizar switches y BID (#48)
  const normalizedSwitches = rawSwitches.map((sw, idx) => {
    const bridgePriority = normalizeBridgePriority(sw.bridgePriority);
    const macAddress = normalizeMacAddress(sw.macAddress, idx + 1);
    return {
      id: sw.id,
      label: sw.label,
      bridgePriority,
      macAddress,
      bridgeId: `${bridgePriority}.${macAddress}`,
    };
  });

  // 2. Elección de Root Bridge (#49)
  const rootSwitch = [...normalizedSwitches].sort(compareBridgeId)[0];

  // 3. Construcción de adyacencia con costos (#51)
  const switchMap = new Map(normalizedSwitches.map((s) => [s.id, s]));
  const activeLinks = rawLinks.filter(
    (l) => l.enabled !== false && switchMap.has(l.source) && switchMap.has(l.target)
  );

  const adj = new Map<string, Array<{ link: StpLinkInput; neighborId: string; cost: number }>>();
  normalizedSwitches.forEach((s) => adj.set(s.id, []));

  for (const link of activeLinks) {
    const cost = getStpPortCost(link.bandwidthMbps, link.customCost);
    adj.get(link.source)!.push({ link, neighborId: link.target, cost });
    adj.get(link.target)!.push({ link, neighborId: link.source, cost });
  }

  // 3b. Un Root Bridge por grupo de switches conectados (si la red está partida,
  //     cada parte elige el suyo, como haría STP real en cada dominio).
  const rootBySwitch: Record<string, string> = {};
  const rootIds = new Set<string>();
  const seen = new Set<string>();
  for (const start of normalizedSwitches) {
    if (seen.has(start.id)) continue;
    const group: typeof normalizedSwitches = [];
    const queue = [start.id];
    seen.add(start.id);
    while (queue.length > 0) {
      const id = queue.shift()!;
      group.push(switchMap.get(id)!);
      for (const { neighborId } of adj.get(id)!) {
        if (!seen.has(neighborId)) {
          seen.add(neighborId);
          queue.push(neighborId);
        }
      }
    }
    const groupRoot = [...group].sort(compareBridgeId)[0];
    rootIds.add(groupRoot.id);
    for (const sw of group) rootBySwitch[sw.id] = groupRoot.id;
  }

  // 4. Camino más corto hacia Root Bridge (Dijkstra determinista por BID)
  const rootPathCost = new Map<string, number>();
  const bestParentEdge = new Map<string, { edgeId: string; parentId: string }>();
  const visited = new Set<string>();

  normalizedSwitches.forEach((s) => rootPathCost.set(s.id, Infinity));
  for (const id of rootIds) rootPathCost.set(id, 0);

  while (visited.size < normalizedSwitches.length) {
    let currentId: string | null = null;
    let bestCost = Infinity;

    for (const sw of normalizedSwitches) {
      if (visited.has(sw.id)) continue;
      const c = rootPathCost.get(sw.id)!;
      if (
        c < bestCost ||
        (c === bestCost && currentId !== null && compareBridgeId(sw, switchMap.get(currentId)!) < 0)
      ) {
        bestCost = c;
        currentId = sw.id;
      }
    }

    if (currentId === null || bestCost === Infinity) break;
    visited.add(currentId);

    for (const { link, neighborId, cost } of adj.get(currentId)!) {
      if (visited.has(neighborId)) continue;
      const candidateCost = bestCost + cost;
      const prevCost = rootPathCost.get(neighborId)!;
      const prevParent = bestParentEdge.get(neighborId);

      const isBetter =
        candidateCost < prevCost ||
        (candidateCost === prevCost &&
          prevParent !== undefined &&
          (compareBridgeId(switchMap.get(currentId)!, switchMap.get(prevParent.parentId)!) < 0 ||
            (currentId === prevParent.parentId && link.id.localeCompare(prevParent.edgeId) < 0)));

      if (isBetter) {
        rootPathCost.set(neighborId, candidateCost);
        bestParentEdge.set(neighborId, { edgeId: link.id, parentId: currentId });
      }
    }
  }

  // 5. Asignación de roles RP, DP y BLK (#50)
  const switchesResult: Record<string, StpSwitchResult> = {};
  for (const sw of normalizedSwitches) {
    const isRoot = rootIds.has(sw.id);
    switchesResult[sw.id] = {
      switchId: sw.id,
      label: sw.label,
      bridgePriority: sw.bridgePriority,
      macAddress: sw.macAddress,
      bridgeId: sw.bridgeId,
      isRoot,
      rootPathCost: rootPathCost.get(sw.id) ?? Infinity,
      rootPortEdgeId: isRoot ? null : bestParentEdge.get(sw.id)?.edgeId ?? null,
    };
  }

  const portsByEdge: Record<string, { source: StpPortInfo; target: StpPortInfo }> = {};
  const activeEdgeIds: string[] = [];
  const blockedEdgeIds: string[] = [];
  let totalActiveCost = 0;

  for (const link of rawLinks) {
    const cost = getStpPortCost(link.bandwidthMbps, link.customCost);
    const srcSw = switchesResult[link.source];
    const dstSw = switchesResult[link.target];

    if (link.enabled === false || !srcSw || !dstSw) {
      portsByEdge[link.id] = {
        source: {
          edgeId: link.id,
          switchId: link.source,
          neighborId: link.target,
          portName: link.sourcePort ?? 'Fa0/1',
          role: 'DISABLED',
          state: 'DISABLED',
          pathCost: cost,
          stateElapsedSec: 0,
          remainingToForwardSec: 0,
        },
        target: {
          edgeId: link.id,
          switchId: link.target,
          neighborId: link.source,
          portName: link.targetPort ?? 'Fa0/1',
          role: 'DISABLED',
          state: 'DISABLED',
          pathCost: cost,
          stateElapsedSec: 0,
          remainingToForwardSec: 0,
        },
      };
      blockedEdgeIds.push(link.id);
      continue;
    }

    let sourceRole: StpPortRole;
    let targetRole: StpPortRole;

    if (srcSw.rootPortEdgeId === link.id) {
      sourceRole = 'ROOT';
      targetRole = 'DESIGNATED';
    } else if (dstSw.rootPortEdgeId === link.id) {
      targetRole = 'ROOT';
      sourceRole = 'DESIGNATED';
    } else {
      const sourceWinsDp =
        srcSw.rootPathCost < dstSw.rootPathCost ||
        (srcSw.rootPathCost === dstSw.rootPathCost &&
          compareBridgeId(switchMap.get(link.source)!, switchMap.get(link.target)!) <= 0);

      sourceRole = sourceWinsDp ? 'DESIGNATED' : 'BLOCKED';
      targetRole = sourceWinsDp ? 'BLOCKED' : 'DESIGNATED';
    }

    const isBlocked = sourceRole === 'BLOCKED' || targetRole === 'BLOCKED';
    if (isBlocked) {
      blockedEdgeIds.push(link.id);
    } else {
      activeEdgeIds.push(link.id);
      totalActiveCost += cost;
    }

    const initialTransitSec = timers.forwardDelay * 2;

    portsByEdge[link.id] = {
      source: {
        edgeId: link.id,
        switchId: link.source,
        neighborId: link.target,
        portName: link.sourcePort ?? 'Gi0/1',
        role: sourceRole,
        state: sourceRole === 'BLOCKED' ? 'BLOCKING' : 'LISTENING',
        pathCost: cost,
        stateElapsedSec: 0,
        remainingToForwardSec: sourceRole === 'BLOCKED' ? 0 : initialTransitSec,
      },
      target: {
        edgeId: link.id,
        switchId: link.target,
        neighborId: link.source,
        portName: link.targetPort ?? 'Gi0/1',
        role: targetRole,
        state: targetRole === 'BLOCKED' ? 'BLOCKING' : 'LISTENING',
        pathCost: cost,
        stateElapsedSec: 0,
        remainingToForwardSec: targetRole === 'BLOCKED' ? 0 : initialTransitSec,
      },
    };
  }

  return {
    rootBridgeId: rootSwitch.bridgeId,
    rootSwitchId: rootSwitch.id,
    rootSwitchIds: [...rootIds],
    rootBySwitch,
    partitionCount: rootIds.size,
    switches: switchesResult,
    portsByEdge,
    activeEdgeIds,
    blockedEdgeIds,
    totalActiveCost,
    clockSec: 0,
    timers,
    converged: false,
  };
}

/** #52 - Avance del reloj y máquina de estados STP (Blocking -> Listening -> Learning -> Forwarding) */
export function advanceStpClock(
  sim: StpSimulationResult,
  deltaSec: number
): StpSimulationResult {
  const nextClock = +(sim.clockSec + deltaSec).toFixed(2);
  const { forwardDelay } = sim.timers;
  const fullTransition = forwardDelay * 2;
  let allConverged = true;

  const updatePort = (port: StpPortInfo): StpPortInfo => {
    if (port.role === 'DISABLED') return { ...port, state: 'DISABLED', remainingToForwardSec: 0 };
    if (port.role === 'BLOCKED') return { ...port, state: 'BLOCKING', remainingToForwardSec: 0 };

    const elapsed = Math.min(fullTransition, +(port.stateElapsedSec + deltaSec).toFixed(2));
    const remaining = Math.max(0, +(fullTransition - elapsed).toFixed(2));

    let state: StpPortState = 'LISTENING';
    if (elapsed >= fullTransition) {
      state = 'FORWARDING';
    } else if (elapsed >= forwardDelay) {
      state = 'LEARNING';
      allConverged = false;
    } else {
      state = 'LISTENING';
      allConverged = false;
    }

    return {
      ...port,
      stateElapsedSec: elapsed,
      remainingToForwardSec: remaining,
      state,
    };
  };

  const nextPortsByEdge: StpSimulationResult['portsByEdge'] = {};
  for (const [edgeId, pair] of Object.entries(sim.portsByEdge)) {
    nextPortsByEdge[edgeId] = {
      source: updatePort(pair.source),
      target: updatePort(pair.target),
    };
  }

  return {
    ...sim,
    clockSec: nextClock,
    portsByEdge: nextPortsByEdge,
    converged: allConverged,
  };
}

/** #52 - Estima tiempos de reconvergencia STP (802.1D) vs RSTP (802.1w) para enlaces caídos */
export function estimateStpVsRstpFailover(
  prevSim: StpSimulationResult | null,
  disabledLinkIds: string[],
  deviceLabels: Record<string, string>
): StpLinkFailoverEstimate[] {
  if (!prevSim || disabledLinkIds.length === 0) return [];

  const { forwardDelay, maxAge } = prevSim.timers;

  return disabledLinkIds.map((linkId) => {
    const pair = prevSim.portsByEdge[linkId];
    const srcId = pair?.source.switchId ?? '';
    const dstId = pair?.target.switchId ?? '';
    const sourceLabel = deviceLabels[srcId] ?? srcId;
    const targetLabel = deviceLabels[dstId] ?? dstId;

    const touchesRootBridge =
      srcId === prevSim.rootSwitchId || dstId === prevSim.rootSwitchId;

    const srcRole = pair?.source.role ?? 'NONE';
    const dstRole = pair?.target.role ?? 'NONE';
    const previousRoles = `${sourceLabel}: ${srcRole} · ${targetLabel}: ${dstRole}`;

    const hadBlockedOrAlternate = srcRole === 'BLOCKED' || dstRole === 'BLOCKED';
    const lostRootPath = srcRole === 'ROOT' || dstRole === 'ROOT';

    const stpConvergenceSec = hadBlockedOrAlternate
      ? forwardDelay * 2
      : lostRootPath || touchesRootBridge
      ? maxAge + forwardDelay * 2
      : maxAge + forwardDelay;

    const rstpConvergenceSec = hadBlockedOrAlternate
      ? 1
      : touchesRootBridge
      ? 3
      : 2;

    const reason = touchesRootBridge
      ? `Involucra al Root Bridge (${prevSim.switches[prevSim.rootSwitchId]?.label ?? prevSim.rootSwitchId}); STP espera temporizadores de envejecimiento y propagación, mientras RSTP negocia rápido.`
      : lostRootPath
      ? `Afecta un puerto ROOT; STP espera temporizadores (${maxAge}s/${forwardDelay}s) y RSTP conmuta mediante puerto Alternate.`
      : hadBlockedOrAlternate
      ? `Enlace con puerto bloqueado/respaldo; RSTP promueve el Alternate casi al instante.`
      : `Enlace designado entre switches; RSTP converge en pocos segundos frente a los temporizadores clásicos de STP.`;

    return {
      linkId,
      sourceLabel,
      targetLabel,
      touchesRootBridge,
      previousRoles,
      stpConvergenceSec,
      rstpConvergenceSec,
      reason,
    };
  });
}