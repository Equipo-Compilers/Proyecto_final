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
import {
  createEmptyNetwork,
  type ElementStatus,
  type Network,
  type Position,
} from "../core/model/network";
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
import { buildStpInputs } from "../core/vendors/stpAdapter";

export interface FailureSequenceEvent {
  id: string;
  targetType: "device" | "link";
  targetId: string;
  status: ElementStatus;
  atSeconds: number;
}

export interface FailureComparison {
  algorithmId: AlgorithmId;
  previousCost: number;
  currentCost: number | null;
  previousLinkIds: string[];
  currentLinkIds: string[];
  addedLinkIds: string[];
  removedLinkIds: string[];
  wasConnected: boolean;
  isConnected: boolean | null;
  message: string | null;
}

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
  failureComparison: FailureComparison | null;

  // Secuencia automatizada de fallas (#46)
  failureSequence: FailureSequenceEvent[];
  failureSequencePlaying: boolean;
  failureSequenceElapsedMs: number;
  failureSequenceIndex: number;
  failureSequenceRepeat: boolean;
  addFailureSequenceEvent: (event: Omit<FailureSequenceEvent, "id">) => void;
  removeFailureSequenceEvent: (id: string) => void;
  clearFailureSequence: () => void;
  setFailureSequenceRepeat: (repeat: boolean) => void;
  playFailureSequence: () => void;
  pauseFailureSequence: () => void;
  resetFailureSequence: () => void;
  tickFailureSequence: (elapsedMs: number) => void;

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

  // Acciones para simulación de fallas (#40)
  setDeviceStatus: (id: string, status: ElementStatus) => void;
  setLinkStatus: (id: string, status: ElementStatus) => void;
  toggleDeviceStatus: (id: string) => void;
  toggleLinkStatus: (id: string) => void;

  setAnalysisMode: (mode: AnalysisMode) => void;
  selectAlgorithm: (id: AlgorithmId) => void;
  setStartNode: (id: string | null) => void;
  setDestination: (id: string | null) => void;
  selectRouter: (id: string | null) => void;
  selectDevice: (id: string | null) => void;
  updateDevice: (id: string, patch: DeviceProfilePatch) => void;
  runSelectedAlgorithm: () => void;
  clearResult: () => void;
  clearFailureComparison: () => void;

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

/**
 * Construye una copia operativa de la red usando únicamente elementos UP.
 * Un enlace también queda fuera si alguno de sus extremos está DOWN.
 */
export function buildEffectiveNetwork(network: Network): Network {
  const activeDevices = network.devices.filter((device) => device.status === "up");
  const activeDeviceIds = new Set(activeDevices.map((device) => device.id));

  const activeLinks = network.links.filter(
    (link) =>
      link.status === "up" &&
      activeDeviceIds.has(link.source) &&
      activeDeviceIds.has(link.target)
  );

  return {
    ...network,
    devices: activeDevices,
    links: activeLinks,
  };
}

function buildStpFromNetwork(
  network: Network,
  timers: StpTimersConfig,
  disabledLinkIds: string[]
): StpSimulationResult | null {
  // El adaptador aplica el perfil de cada switch: costo de puerto por marca/velocidad
  // y prioridad por defecto del perfil (fase 6).
  const inputs = buildStpInputs(network.devices, network.links, disabledLinkIds);
  if (inputs.switches.length === 0) return null;
  return computeStpTopology(inputs.switches, inputs.links, timers);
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

  const recalculateAfterFailure = (previousResult: AlgorithmResult | null) => {
    const { network, selectedAlgorithmId, startNodeId } = get();
    if (!previousResult) {
      set({ ...RESET_RESULT, failureComparison: null, lastError: null });
      return;
    }

    const effectiveNetwork = buildEffectiveNetwork(network);
    const layerNetwork = networkForLayer(
      effectiveNetwork,
      ALGORITHMS[selectedAlgorithmId].layer
    );
    const problems = validateNetwork(effectiveNetwork);

    try {
      if (effectiveNetwork.devices.length === 0 || layerNetwork.devices.length === 0 || problems.length > 0) {
        const message = effectiveNetwork.devices.length === 0
          ? "No hay dispositivos activos."
          : layerNetwork.devices.length === 0
            ? "No hay dispositivos activos compatibles con este algoritmo."
            : problems[0];
        set({
          ...RESET_RESULT,
          failureComparison: {
            algorithmId: selectedAlgorithmId,
            previousCost: previousResult.totalCost,
            currentCost: null,
            previousLinkIds: previousResult.selectedLinkIds,
            currentLinkIds: [],
            addedLinkIds: [],
            removedLinkIds: previousResult.selectedLinkIds,
            wasConnected: previousResult.isConnected,
            isConnected: null,
            message,
          },
          lastError: message,
        });
        return;
      }

      const effectiveStartNodeId =
        startNodeId !== null && layerNetwork.devices.some((device) => device.id === startNodeId)
          ? startNodeId
          : null;
      const nextResult = runAlgorithm(
        selectedAlgorithmId,
        effectiveNetwork,
        effectiveStartNodeId === null ? {} : { startNodeId: effectiveStartNodeId }
      );
      const oldIds = new Set(previousResult.selectedLinkIds);
      const newIds = new Set(nextResult.selectedLinkIds);

      set({
        result: nextResult,
        stepIndex: null,
        packet: { ...IDLE_PACKET, speed: get().packet.speed },
        lastError: null,
        failureComparison: {
          algorithmId: selectedAlgorithmId,
          previousCost: previousResult.totalCost,
          currentCost: nextResult.totalCost,
          previousLinkIds: previousResult.selectedLinkIds,
          currentLinkIds: nextResult.selectedLinkIds,
          addedLinkIds: nextResult.selectedLinkIds.filter((id) => !oldIds.has(id)),
          removedLinkIds: previousResult.selectedLinkIds.filter((id) => !newIds.has(id)),
          wasConnected: previousResult.isConnected,
          isConnected: nextResult.isConnected,
          message: null,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo recalcular la red.";
      set({ ...RESET_RESULT, lastError: message });
    }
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
    failureComparison: null,
    failureSequence: [],
    failureSequencePlaying: false,
    failureSequenceElapsedMs: 0,
    failureSequenceIndex: 0,
    failureSequenceRepeat: false,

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
                      d.macAddress ??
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
      const error = applyStructural((n) => opUpdateLinkCost(n, id, cost)).error;
      if (error === null) {
        // Guarda la velocidad: el STP calcula el costo según la marca de los switches (fase 6).
        set((s) => ({
          network: {
            ...s.network,
            links: s.network.links.map((l) => (l.id === id ? { ...l, speedMbps: bandwidthMbps } : l)),
          },
        }));
        recomputeStpIfActive();
      }
      return error;
    },

    // --- Simulación de fallas (#40) ---
    setDeviceStatus: (id, status) => {
      const current = get().network.devices.find((device) => device.id === id);
      if (!current || current.status === status) return;
      const previousResult = get().result;

      set((state) => ({
        network: {
          ...state.network,
          devices: state.network.devices.map((device) =>
            device.id === id ? { ...device, status } : device
          ),
        },
        ...RESET_RESULT,
        lastError: null,
        ...(status === "down" && get().startNodeId === id
          ? { startNodeId: null }
          : {}),
        ...(status === "down" && get().destinationId === id
          ? { destinationId: null }
          : {}),
        ...(status === "down" && get().selectedDeviceId === id
          ? { selectedDeviceId: null }
          : {}),
        ...(status === "down" && get().selectedRouterId === id
          ? { selectedRouterId: null }
          : {}),
      }));

      recomputeStpIfActive();
      recalculateAfterFailure(previousResult);
    },

    setLinkStatus: (id, status) => {
      const current = get().network.links.find((link) => link.id === id);
      if (!current || current.status === status) return;
      const previousResult = get().result;

      set((state) => ({
        network: {
          ...state.network,
          links: state.network.links.map((link) =>
            link.id === id ? { ...link, status } : link
          ),
        },
        ...RESET_RESULT,
        lastError: null,
      }));

      recomputeStpIfActive();
      recalculateAfterFailure(previousResult);
    },

    toggleDeviceStatus: (id) => {
      const device = get().network.devices.find((item) => item.id === id);
      if (!device) return;
      get().setDeviceStatus(id, device.status === "up" ? "down" : "up");
    },

    toggleLinkStatus: (id) => {
      const link = get().network.links.find((item) => item.id === id);
      if (!link) return;
      get().setLinkStatus(id, link.status === "up" ? "down" : "up");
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

      // Cambiar marca o modelo también cambia costos y prioridad por defecto del STP.
      if (
        patch.stpPriority !== undefined ||
        patch.macAddress !== undefined ||
        patch.vendor !== undefined ||
        patch.model !== undefined
      ) {
        recomputeStpIfActive();
      }
    },

    runSelectedAlgorithm: () => {
      const { network, selectedAlgorithmId, startNodeId } = get();
      const effectiveNetwork = buildEffectiveNetwork(network);

      if (effectiveNetwork.devices.length === 0) {
        set({
          ...RESET_RESULT,
          lastError:
            "No hay dispositivos activos. Enciende al menos un dispositivo para ejecutar un algoritmo.",
        });
        return;
      }

      const layerNetwork = networkForLayer(
        effectiveNetwork,
        ALGORITHMS[selectedAlgorithmId].layer
      );

      if (layerNetwork.devices.length === 0) {
        set({
          ...RESET_RESULT,
          lastError:
            ALGORITHMS[selectedAlgorithmId].layer === "layer3"
              ? "En capa 3 solo participan los routers activos. Enciende o agrega al menos un router."
              : "No hay dispositivos activos compatibles con este algoritmo.",
        });
        return;
      }

      const problems = validateNetwork(effectiveNetwork);
      if (problems.length > 0) {
        set({ ...RESET_RESULT, lastError: problems[0] });
        return;
      }

      // Si el nodo inicial fue apagado, el algoritmo seleccionará uno activo.
      const effectiveStartNodeId =
        startNodeId !== null && layerNetwork.devices.some((device) => device.id === startNodeId)
          ? startNodeId
          : null;

      try {
        const result = runAlgorithm(
          selectedAlgorithmId,
          effectiveNetwork,
          effectiveStartNodeId === null ? {} : { startNodeId: effectiveStartNodeId }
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

    clearResult: () => set({ ...RESET_RESULT, failureComparison: null }),
    clearFailureComparison: () => set({ failureComparison: null }),

    // --- Secuencia automatizada de fallas (#46) ---
    addFailureSequenceEvent: (event) => {
      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `failure-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      set((state) => ({
        failureSequence: [...state.failureSequence, { ...event, id }].sort(
          (a, b) => a.atSeconds - b.atSeconds
        ),
        failureSequencePlaying: false,
        failureSequenceElapsedMs: 0,
        failureSequenceIndex: 0,
      }));
    },

    removeFailureSequenceEvent: (id) =>
      set((state) => ({
        failureSequence: state.failureSequence.filter((event) => event.id !== id),
        failureSequencePlaying: false,
        failureSequenceElapsedMs: 0,
        failureSequenceIndex: 0,
      })),

    clearFailureSequence: () =>
      set({
        failureSequence: [],
        failureSequencePlaying: false,
        failureSequenceElapsedMs: 0,
        failureSequenceIndex: 0,
      }),

    setFailureSequenceRepeat: (repeat) => set({ failureSequenceRepeat: repeat }),

    playFailureSequence: () => {
      const { failureSequence } = get();
      if (failureSequence.length === 0) return;
      if (get().failureSequenceIndex >= failureSequence.length) {
        set({ failureSequenceElapsedMs: 0, failureSequenceIndex: 0 });
      }
      set({ failureSequencePlaying: true });
    },

    pauseFailureSequence: () => set({ failureSequencePlaying: false }),

    resetFailureSequence: () =>
      set({
        failureSequencePlaying: false,
        failureSequenceElapsedMs: 0,
        failureSequenceIndex: 0,
      }),

    tickFailureSequence: (elapsedMs) => {
      let state = get();
      if (!state.failureSequencePlaying || state.failureSequence.length === 0) return;

      let elapsed = state.failureSequenceElapsedMs + Math.max(0, elapsedMs);
      let index = state.failureSequenceIndex;
      let guard = 0;

      while (index < state.failureSequence.length && guard < state.failureSequence.length) {
        const event = state.failureSequence[index];
        if (event.atSeconds * 1000 > elapsed) break;

        if (event.targetType === "device") {
          get().setDeviceStatus(event.targetId, event.status);
        } else {
          get().setLinkStatus(event.targetId, event.status);
        }
        index += 1;
        guard += 1;
      }

      state = get();
      const finished = index >= state.failureSequence.length;
      if (finished && state.failureSequenceRepeat) {
        set({
          failureSequenceElapsedMs: 0,
          failureSequenceIndex: 0,
          failureSequencePlaying: true,
        });
      } else {
        set({
          failureSequenceElapsedMs: elapsed,
          failureSequenceIndex: index,
          failureSequencePlaying: finished ? false : state.failureSequencePlaying,
        });
      }
    },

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

