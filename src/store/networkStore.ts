import { create } from "zustand";

import { ALGORITHMS, getAlgorithmsForMode, runAlgorithm } from "../core/algorithms/registry";
import {
  DEFAULT_STP_TIMERS,
  advanceStpClock,
  computeStpTopology,
  estimateStpVsRstpFailover,
  getStpPortCost,
  normalizeBridgePriority,
  normalizeMacAddress,
  type StpLinkFailoverEstimate,
  type StpSimulationResult,
  type StpTimersConfig,
} from "../core/algorithms/stp";
import { loadNetwork, saveNetwork } from "../core/io/storage";
import type { AlgorithmId, AlgorithmResult, AnalysisMode } from "../core/model/algorithmResult";
import { createEmptyNetwork, type Network, type Position } from "../core/model/network";
import {
  addDevice as opAddDevice,
  addLink as opAddLink,
  moveDevice as opMoveDevice,
  removeDevice as opRemoveDevice,
  removeLink as opRemoveLink,
  renameDevice as opRenameDevice,
  updateLinkCost as opUpdateLinkCost,
  type AddDeviceInput,
  type OpResult,
} from "../core/model/networkOps";
import { networkForLayer } from "../core/utils/layers";
import { layoutNetwork } from "../core/utils/layout";
import { IDLE_PACKET, advanceProgress, type PacketState } from "../core/utils/packetAnimation";
import { getRoutePath } from "../core/utils/routing";
import { validateNetwork } from "../core/validation/validator";

export interface NetworkState {
  network: Network;
  analysisMode: AnalysisMode;
  selectedAlgorithmId: AlgorithmId;
  startNodeId: string | null;
  destinationId: string | null;
  selectedRouterId: string | null;
  selectedDeviceId: string | null;
  result: AlgorithmResult | null;
  packet: PacketState;
  stepIndex: number | null;
  lastError: string | null;

  // Estado del protocolo STP (#48 - #52)
  stpSimulation: StpSimulationResult | null;
  stpTimers: StpTimersConfig;
  stpClockPlaying: boolean;
  stpClockSpeed: number;
  disabledLinkIds: string[];
  stpFailoverEstimates: StpLinkFailoverEstimate[];

  setNetwork: (network: Network) => void;
  clearNetwork: () => void;

  addDevice: (input?: AddDeviceInput) => string | null;
  removeDevice: (id: string) => string | null;
  moveDevice: (id: string, position: Position) => string | null;
  renameDevice: (id: string, label: string) => string | null;
  autoLayout: () => void;
  addLink: (source: string, target: string, cost: number) => string | null;
  removeLink: (id: string) => string | null;
  updateLinkCost: (id: string, cost: number) => string | null;
  setLinkBandwidth: (id: string, bandwidthMbps: number) => string | null;

  setAnalysisMode: (mode: AnalysisMode) => void;
  selectAlgorithm: (id: AlgorithmId) => void;
  setStartNode: (id: string | null) => void;
  setDestination: (id: string | null) => void;
  selectRouter: (id: string | null) => void;
  selectDevice: (id: string | null) => void;
  updateDevice: (id: string, patch: DeviceProfilePatch) => void;
  runSelectedAlgorithm: () => void;
  clearResult: () => void;

  // Acciones STP (#48 - #52)
  runStpSimulation: () => void;
  clearStpSimulation: () => void;
  setStpTimers: (timers: Partial<StpTimersConfig>) => void;
  toggleLinkEnabled: (linkId: string) => void;
  playStpClock: () => void;
  pauseStpClock: () => void;
  stepStpClock: (seconds?: number) => void;
  resetStpClock: () => void;
  setStpClockSpeed: (speed: number) => void;
  tickStpClock: (elapsedMs: number) => void;

  playPacket: () => void;
  pausePacket: () => void;
  resetPacket: () => void;
  setPacketSpeed: (speed: number) => void;
  tickPacket: (elapsedMs: number) => void;

  startSteps: () => void;
  nextStep: () => void;
  previousStep: () => void;
  showFinal: () => void;
  clearError: () => void;
}

/** Campos de perfil de fabricante y STP (#48) editables en un dispositivo. */
export interface DeviceProfilePatch {
  vendor?: string;
  model?: string;
  stpPriority?: number;
  macAddress?: string;
}

const RESET_RESULT = { result: null, stepIndex: null, packet: IDLE_PACKET } as const;

function buildStpFromNetwork(
  network: Network,
  timers: StpTimersConfig,
  disabledLinkIds: string[]
): StpSimulationResult | null {
  const switches = network.devices.filter((d) => d.kind === "switch");
  if (switches.length === 0) return null;

  const switchIds = new Set(switches.map((s) => s.id));
  const disabledSet = new Set(disabledLinkIds);

  const stpSwitches = switches.map((sw, idx) => ({
    id: sw.id,
    label: sw.label,
    bridgePriority: normalizeBridgePriority(sw.stpPriority),
    macAddress: normalizeMacAddress((sw as { macAddress?: string }).macAddress, idx + 1),
  }));

  const stpLinks = network.links
    .filter((l) => switchIds.has(l.source) && switchIds.has(l.target))
    .map((l) => ({
      id: l.id,
      source: l.source,
      target: l.target,
      customCost: l.cost,
      enabled: !disabledSet.has(l.id),
    }));

  return computeStpTopology(stpSwitches, stpLinks, timers);
}

export const useNetworkStore = create<NetworkState>()((set, get) => {
  const recomputeStpIfActive = () => {
    const { stpSimulation, network, stpTimers, disabledLinkIds } = get();
    if (!stpSimulation) return;
    set({
      stpSimulation: buildStpFromNetwork(network, stpTimers, disabledLinkIds),
      stpClockPlaying: false,
    });
  };

  const applyStructural = (op: (n: Network) => OpResult): OpResult => {
    const r = op(get().network);
    if (r.error === null) {
      set({ network: r.network, ...RESET_RESULT, lastError: null });
      recomputeStpIfActive();
    } else {
      set({ lastError: r.error });
    }
    return r;
  };

  const applyCosmetic = (op: (n: Network) => OpResult): OpResult => {
    const r = op(get().network);
    if (r.error === null) set({ network: r.network });
    else set({ lastError: r.error });
    return r;
  };

  return {
    network: loadNetwork() ?? createEmptyNetwork(),
    analysisMode: "layer2",
    selectedAlgorithmId: "kruskal",
    startNodeId: null,
    destinationId: null,
    selectedRouterId: null,
    selectedDeviceId: null,
    result: null,
    packet: IDLE_PACKET,
    stepIndex: null,
    lastError: null,

    stpSimulation: null,
    stpTimers: DEFAULT_STP_TIMERS,
    stpClockPlaying: false,
    stpClockSpeed: 1,
    disabledLinkIds: [],
    stpFailoverEstimates: [],

    setNetwork: (network) =>
      set({
        network,
        startNodeId: null,
        destinationId: null,
        selectedRouterId: null,
        selectedDeviceId: null,
        stpSimulation: null,
        stpClockPlaying: false,
        disabledLinkIds: [],
        stpFailoverEstimates: [],
        ...RESET_RESULT,
        lastError: null,
      }),

    clearNetwork: () =>
      set({
        network: createEmptyNetwork(),
        startNodeId: null,
        destinationId: null,
        selectedRouterId: null,
        selectedDeviceId: null,
        stpSimulation: null,
        stpClockPlaying: false,
        disabledLinkIds: [],
        stpFailoverEstimates: [],
        ...RESET_RESULT,
        lastError: null,
      }),

    addDevice: (input) => {
      const res = applyStructural((n) => opAddDevice(n, input));
      if (res.error === null && res.createdId) {
        const count = get().network.devices.filter((d) => d.kind === "switch").length;
        set((s) => ({
          network: {
            ...s.network,
            devices: s.network.devices.map((d) =>
              d.id === res.createdId && d.kind === "switch"
                ? {
                    ...d,
                    stpPriority: d.stpPriority ?? 32768,
                    macAddress:
                      (d as { macAddress?: string }).macAddress ??
                      normalizeMacAddress(undefined, count),
                  }
                : d
            ),
          },
        }));
        recomputeStpIfActive();
      }
      return res.createdId ?? null;
    },

    removeDevice: (id) => {
      const r = applyStructural((n) => opRemoveDevice(n, id));
      if (r.error === null) {
        const s = get();
        if (s.startNodeId === id) set({ startNodeId: null });
        if (s.destinationId === id) set({ destinationId: null });
        if (s.selectedRouterId === id) set({ selectedRouterId: null });
        if (s.selectedDeviceId === id) set({ selectedDeviceId: null });
      }
      return r.error;
    },

    moveDevice: (id, position) => applyCosmetic((n) => opMoveDevice(n, id, position)).error,
    renameDevice: (id, label) => {
      const err = applyCosmetic((n) => opRenameDevice(n, id, label)).error;
      if (err === null) recomputeStpIfActive();
      return err;
    },
    autoLayout: () => set({ network: layoutNetwork(get().network) }),

    addLink: (source, target, cost) =>
      applyStructural((n) => opAddLink(n, source, target, cost)).error,
    removeLink: (id) => {
      set((s) => ({
        disabledLinkIds: s.disabledLinkIds.filter((lid) => lid !== id),
        stpFailoverEstimates: s.stpFailoverEstimates.filter((est) => est.linkId !== id),
      }));
      return applyStructural((n) => opRemoveLink(n, id)).error;
    },
    updateLinkCost: (id, cost) => applyStructural((n) => opUpdateLinkCost(n, id, cost)).error,

    setLinkBandwidth: (id, bandwidthMbps) => {
      const cost = getStpPortCost(bandwidthMbps);
      return applyStructural((n) => opUpdateLinkCost(n, id, cost)).error;
    },

    setAnalysisMode: (mode) => {
      if (mode === get().analysisMode) return;
      set({
        analysisMode: mode,
        selectedAlgorithmId: getAlgorithmsForMode(mode)[0].id,
        startNodeId: null,
        destinationId: null,
        ...RESET_RESULT,
        lastError: null,
      });
    },

    selectAlgorithm: (id) =>
      set({
        selectedAlgorithmId: id,
        analysisMode: ALGORITHMS[id].layer,
        ...RESET_RESULT,
        lastError: null,
      }),

    setStartNode: (id) => set({ startNodeId: id, ...RESET_RESULT, lastError: null }),

    setDestination: (id) =>
      set({ destinationId: id, packet: { ...IDLE_PACKET, speed: get().packet.speed } }),
    selectRouter: (id) => set({ selectedRouterId: id }),
    selectDevice: (id) => set({ selectedDeviceId: id }),

    updateDevice: (id, patch) => {
      const cleanPatch: DeviceProfilePatch = { ...patch };
      if (patch.stpPriority !== undefined) {
        cleanPatch.stpPriority = normalizeBridgePriority(patch.stpPriority);
      }
      if (patch.macAddress !== undefined) {
        cleanPatch.macAddress = normalizeMacAddress(patch.macAddress);
      }

      set((s) => ({
        network: {
          ...s.network,
          devices: s.network.devices.map((d) => (d.id === id ? { ...d, ...cleanPatch } : d)),
        },
      }));

      if (patch.stpPriority !== undefined || patch.macAddress !== undefined) {
        recomputeStpIfActive();
      }
    },

    runSelectedAlgorithm: () => {
      const { network, selectedAlgorithmId, startNodeId } = get();
      if (network.devices.length === 0) {
        set({ lastError: "Agrega al menos un dispositivo antes de ejecutar un algoritmo." });
        return;
      }
      if (networkForLayer(network, ALGORITHMS[selectedAlgorithmId].layer).devices.length === 0) {
        set({
          ...RESET_RESULT,
          lastError:
            "En capa 3 solo participan los routers. Agrega al menos un router o carga un ejemplo de capa 3.",
        });
        return;
      }
      const problems = validateNetwork(network);
      if (problems.length > 0) {
        set({ result: null, stepIndex: null, lastError: problems[0] });
        return;
      }
      try {
        const result = runAlgorithm(
          selectedAlgorithmId,
          network,
          startNodeId === null ? {} : { startNodeId }
        );
        set({
          result,
          stepIndex: null,
          packet: { ...IDLE_PACKET, speed: get().packet.speed },
          lastError: null,
        });
      } catch (error) {
        set({
          ...RESET_RESULT,
          lastError: error instanceof Error ? error.message : "Error desconocido al ejecutar",
        });
      }
    },

    clearResult: () => set({ ...RESET_RESULT }),

    // --- Acciones STP (#48 - #52) ---
    runStpSimulation: () => {
      const { network, stpTimers, disabledLinkIds } = get();
      const sim = buildStpFromNetwork(network, stpTimers, disabledLinkIds);
      if (!sim) {
        set({ lastError: "Agrega al menos un switch para simular el protocolo STP." });
        return;
      }
      const labels = Object.fromEntries(network.devices.map((d) => [d.id, d.label]));
      set({
        stpSimulation: sim,
        stpFailoverEstimates: estimateStpVsRstpFailover(sim, disabledLinkIds, labels),
        stpClockPlaying: false,
        lastError: null,
      });
    },

    clearStpSimulation: () =>
      set({
        stpSimulation: null,
        stpClockPlaying: false,
        disabledLinkIds: [],
        stpFailoverEstimates: [],
      }),

    setStpTimers: (timers) => {
      const nextTimers = { ...get().stpTimers, ...timers };
      const { network, disabledLinkIds } = get();
      const baselineSim =
        get().stpSimulation ?? buildStpFromNetwork(network, nextTimers, disabledLinkIds);
      const labels = Object.fromEntries(network.devices.map((d) => [d.id, d.label]));

      set({
        stpTimers: nextTimers,
        stpFailoverEstimates: estimateStpVsRstpFailover(baselineSim, disabledLinkIds, labels),
      });
      recomputeStpIfActive();
    },

    toggleLinkEnabled: (linkId) => {
      const state = get();
      const prevSim =
        state.stpSimulation ??
        buildStpFromNetwork(state.network, state.stpTimers, state.disabledLinkIds);
      const current = state.disabledLinkIds;
      const next = current.includes(linkId)
        ? current.filter((id) => id !== linkId)
        : [...current, linkId];

      const labels = Object.fromEntries(state.network.devices.map((d) => [d.id, d.label]));
      const estimates = estimateStpVsRstpFailover(prevSim, next, labels);

      set({ disabledLinkIds: next, stpFailoverEstimates: estimates });
      recomputeStpIfActive();
    },

    playStpClock: () => {
      const { stpSimulation } = get();
      if (!stpSimulation) get().runStpSimulation();
      set({ stpClockPlaying: true });
    },

    pauseStpClock: () => set({ stpClockPlaying: false }),

    stepStpClock: (seconds = 5) => {
      let { stpSimulation } = get();
      if (!stpSimulation) {
        get().runStpSimulation();
        stpSimulation = get().stpSimulation;
      }
      if (!stpSimulation) return;
      const next = advanceStpClock(stpSimulation, seconds);
      set({
        stpSimulation: next,
        stpClockPlaying: next.converged ? false : get().stpClockPlaying,
      });
    },

    resetStpClock: () => {
      set({ stpClockPlaying: false });
      recomputeStpIfActive();
    },

    setStpClockSpeed: (speed) => {
      if (speed > 0) set({ stpClockSpeed: speed });
    },

    tickStpClock: (elapsedMs) => {
      const { stpClockPlaying, stpSimulation, stpClockSpeed } = get();
      if (!stpClockPlaying || !stpSimulation) return;
      const deltaSec = (elapsedMs / 1000) * stpClockSpeed;
      const next = advanceStpClock(stpSimulation, deltaSec);
      set({
        stpSimulation: next,
        stpClockPlaying: !next.converged,
      });
    },

    playPacket: () => {
      const { network, result, destinationId, packet } = get();
      const route = getRoutePath(network, result, destinationId);
      if (!route || route.hops.length === 0) return;
      const progress = packet.status === "finished" ? 0 : packet.progress;
      set({ packet: { ...packet, status: "playing", progress } });
    },

    pausePacket: () => {
      const { packet } = get();
      if (packet.status === "playing") set({ packet: { ...packet, status: "paused" } });
    },

    resetPacket: () => set({ packet: { ...IDLE_PACKET, speed: get().packet.speed } }),

    setPacketSpeed: (speed) => {
      if (!(speed > 0)) return;
      set({ packet: { ...get().packet, speed } });
    },

    tickPacket: (elapsedMs) => {
      const { network, result, destinationId, packet } = get();
      if (packet.status !== "playing") return;
      const route = getRoutePath(network, result, destinationId);
      if (!route || route.hops.length === 0) {
        set({ packet: { ...IDLE_PACKET, speed: packet.speed } });
        return;
      }
      const progress = advanceProgress(packet.progress, elapsedMs, route.hops.length, packet.speed);
      set({
        packet: { ...packet, progress, status: progress >= 1 ? "finished" : "playing" },
      });
    },

    startSteps: () => {
      const { result } = get();
      if (result && result.steps.length > 0) set({ stepIndex: -1 });
    },

    nextStep: () => {
      const { result, stepIndex } = get();
      if (!result || result.steps.length === 0) return;
      const next = stepIndex === null ? 0 : stepIndex + 1;
      set({ stepIndex: Math.min(next, result.steps.length - 1) });
    },

    previousStep: () => {
      const { stepIndex } = get();
      if (stepIndex === null) return;
      set({ stepIndex: Math.max(stepIndex - 1, -1) });
    },

    showFinal: () => set({ stepIndex: null }),
    clearError: () => set({ lastError: null }),
  };
});

let saveTimer: ReturnType<typeof setTimeout> | undefined;
useNetworkStore.subscribe((state, previous) => {
  if (state.network === previous.network) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveNetwork(state.network), 300);
});