import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type NodeChange,
  type OnSelectionChangeParams,
} from "@xyflow/react";

import { getLinkStates } from "../../core/model/linkVisualState";
import { getPacketPosition } from "../../core/utils/packetAnimation";
import { getRoutePath } from "../../core/utils/routing";
import { useNetworkStore } from "../../store/networkStore";
import { CostEdge, type CostFlowEdge, type StpEdgePortBadge } from "./CostEdge";
import { EditorToolbar } from "./EditorToolbar";
import { PacketNode, type PacketFlowNode } from "./PacketNode";
import { SwitchNode, type SwitchFlowNode } from "./SwitchNode";

type EditorNode = SwitchFlowNode | PacketFlowNode;

const PACKET_NODE_ID = "__packet__";
const NODE_WIDTH = 120;
const NODE_HEIGHT = 76;
const PACKET_SIZE = 24;

const nodeTypes = {
  switchNode: SwitchNode,
  packetNode: PacketNode,
};

const edgeTypes = {
  costEdge: CostEdge,
};

function normalizeStpPort(raw: unknown): StpEdgePortBadge | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Record<string, unknown>;

  const rawRole = String(p.role ?? "").toUpperCase();
  const role: StpEdgePortBadge["role"] =
    rawRole === "ROOT" || rawRole === "RP"
      ? "ROOT"
      : rawRole === "DESIGNATED" || rawRole === "DP"
        ? "DESIGNATED"
        : rawRole === "BLOCKED" || rawRole === "BLK" || rawRole === "ALTERNATE"
          ? "BLOCKED"
          : "NONE";

  const rawState = String(p.state ?? "").toUpperCase();
  const state: StpEdgePortBadge["state"] =
    rawState === "FORWARDING" || rawState === "FWD"
      ? "FORWARDING"
      : rawState === "LEARNING" || rawState === "LRN"
        ? "LEARNING"
        : rawState === "LISTENING" || rawState === "LSN"
          ? "LISTENING"
          : rawState === "DISABLED" || rawState === "DOWN"
            ? "DISABLED"
            : "BLOCKING";

  const portCost = typeof p.cost === "number" ? p.cost : 4;
  return { role, state, cost: portCost };
}

export function NetworkEditor() {
  const network = useNetworkStore((s) => s.network);
  const analysisMode = useNetworkStore((s) => s.analysisMode);
  const result = useNetworkStore((s) => s.result);
  const failureComparison = useNetworkStore((s) => s.failureComparison);
  const clearFailureComparison = useNetworkStore((s) => s.clearFailureComparison);
  const stepIndex = useNetworkStore((s) => s.stepIndex);
  const startNodeId = useNetworkStore((s) => s.startNodeId);
  const destinationId = useNetworkStore((s) => s.destinationId);
  const selectedRouterId = useNetworkStore((s) => s.selectedRouterId);
  const packet = useNetworkStore((s) => s.packet);

  const stpSimulation = useNetworkStore((s) => s.stpSimulation);
  const stpClockPlaying = useNetworkStore((s) => s.stpClockPlaying);
  const stpClockSpeed = useNetworkStore((s) => s.stpClockSpeed);

  const runSelectedAlgorithm = useNetworkStore((s) => s.runSelectedAlgorithm);
  const runStpSimulation = useNetworkStore((s) => s.runStpSimulation);
  const clearStpSimulation = useNetworkStore((s) => s.clearStpSimulation);
  const playStpClock = useNetworkStore((s) => s.playStpClock);
  const pauseStpClock = useNetworkStore((s) => s.pauseStpClock);
  const stepStpClock = useNetworkStore((s) => s.stepStpClock);
  const resetStpClock = useNetworkStore((s) => s.resetStpClock);
  const setStpClockSpeed = useNetworkStore((s) => s.setStpClockSpeed);
  const tickStpClock = useNetworkStore((s) => s.tickStpClock);

  const selectRouter = useNetworkStore((s) => s.selectRouter);
  const selectDevice = useNetworkStore((s) => s.selectDevice);
  const moveDevice = useNetworkStore((s) => s.moveDevice);
  const renameDevice = useNetworkStore((s) => s.renameDevice);
  const removeDevice = useNetworkStore((s) => s.removeDevice);
  const addLink = useNetworkStore((s) => s.addLink);
  const updateLinkCost = useNetworkStore((s) => s.updateLinkCost);
  const removeLink = useNetworkStore((s) => s.removeLink);
  const toggleDeviceStatus = useNetworkStore((s) => s.toggleDeviceStatus);
  const toggleLinkStatus = useNetworkStore((s) => s.toggleLinkStatus);

  const failureSequence = useNetworkStore((s) => s.failureSequence);
  const failureSequencePlaying = useNetworkStore((s) => s.failureSequencePlaying);
  const failureSequenceElapsedMs = useNetworkStore((s) => s.failureSequenceElapsedMs);
  const failureSequenceIndex = useNetworkStore((s) => s.failureSequenceIndex);
  const failureSequenceRepeat = useNetworkStore((s) => s.failureSequenceRepeat);
  const addFailureSequenceEvent = useNetworkStore((s) => s.addFailureSequenceEvent);
  const removeFailureSequenceEvent = useNetworkStore((s) => s.removeFailureSequenceEvent);
  const clearFailureSequence = useNetworkStore((s) => s.clearFailureSequence);
  const setFailureSequenceRepeat = useNetworkStore((s) => s.setFailureSequenceRepeat);
  const playFailureSequence = useNetworkStore((s) => s.playFailureSequence);
  const pauseFailureSequence = useNetworkStore((s) => s.pauseFailureSequence);
  const resetFailureSequence = useNetworkStore((s) => s.resetFailureSequence);
  const tickFailureSequence = useNetworkStore((s) => s.tickFailureSequence);

  const [sequenceTargetType, setSequenceTargetType] = useState<"device" | "link">("link");
  const [sequenceTargetId, setSequenceTargetId] = useState("");
  const [sequenceStatus, setSequenceStatus] = useState<"up" | "down">("down");
  const [sequenceAtSeconds, setSequenceAtSeconds] = useState("2");

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([]);

  useEffect(() => {
    if (!stpClockPlaying) return;
    const interval = window.setInterval(() => {
      tickStpClock(100);
    }, 100);
    return () => window.clearInterval(interval);
  }, [stpClockPlaying, tickStpClock]);

  useEffect(() => {
    if (!failureSequencePlaying) return;
    const interval = window.setInterval(() => {
      tickFailureSequence(100);
    }, 100);
    return () => window.clearInterval(interval);
  }, [failureSequencePlaying, tickFailureSequence]);

  useEffect(() => {
    const options = sequenceTargetType === "device" ? network.devices : network.links;
    if (!options.some((item) => item.id === sequenceTargetId)) {
      setSequenceTargetId(options[0]?.id ?? "");
    }
  }, [sequenceTargetType, sequenceTargetId, network.devices, network.links]);

  const route = useMemo(
    () => getRoutePath(network, result, destinationId),
    [network, result, destinationId]
  );

  const routeNodeIds = useMemo(() => new Set(route?.deviceIds ?? []), [route]);
  const routeLinkIds = useMemo(() => new Set(route?.linkIds ?? []), [route]);

  const originId = result?.routing?.sourceId ?? startNodeId;

  // Paso actual de Prim seleccionado en el panel de reproducción.
  const primStep =
    result?.algorithmId === "prim" &&
    stepIndex !== null &&
    stepIndex >= 0
      ? result.steps[stepIndex]
      : undefined;

  // Nodos que Prim ya visitó en el paso actual.
  const primVisitedNodeIds = useMemo(
    () => new Set(primStep?.visitedNodeIds ?? []),
    [primStep]
  );

  // Nodo que Prim está procesando actualmente.
  const primCurrentNodeId = primStep?.currentNodeId;

  // Enlaces candidatos que Prim está evaluando en el paso actual.
  const primCandidateLinkIds = useMemo(
    () => new Set(primStep?.candidateLinkIds ?? []),
    [primStep]
  );

  // Enlace que Kruskal está evaluando en el paso actual.
  const kruskalCurrentLinkId =
    result?.algorithmId === "kruskal" &&
    stepIndex !== null &&
    stepIndex >= 0
      ? result.steps[stepIndex]?.linkId
      : undefined;

  const devicePositions = useMemo(
    () => new Map(network.devices.map((d) => [d.id, d.position])),
    [network.devices]
  );

  const packetPosition = useMemo(
    () =>
      packet.status === "idle"
        ? null
        : getPacketPosition(route, devicePositions, packet.progress),
    [packet.status, packet.progress, route, devicePositions]
  );

  const traveledKey = packetPosition
    ? packetPosition.traveledLinkIds.join(",")
    : "";

  const traveledLinkIds = useMemo(
    () => new Set(traveledKey === "" ? [] : traveledKey.split(",")),
    [traveledKey]
  );

  const deviceNodes: SwitchFlowNode[] = useMemo(
    () =>
      network.devices.map((device) => {
        const stpSw = stpSimulation?.switches[device.id];

        return {
          id: device.id,
          type: "switchNode",
          position: device.position,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          style: device.status === "down"
            ? { opacity: 0.38, filter: "grayscale(1)" }
            : undefined,
          data: {
            label: device.label,
            kind: device.kind,
            isStartNode: device.id === originId,
            isDestination: route !== null && device.id === destinationId,
            isRouteNode: routeNodeIds.has(device.id),
            isTableRouter: device.kind === "router" && device.id === selectedRouterId,

            // Indicadores visuales de la reproducción de Prim.
            isPrimVisited: primVisitedNodeIds.has(device.id),
            isPrimCurrent: primCurrentNodeId === device.id,

            // Información de STP.
            isRootBridge: stpSw?.isRoot,
            bridgeId: stpSw?.bridgeId,
            rootPathCost: stpSw?.rootPathCost,

            onRename: renameDevice,
            onDelete: removeDevice,
          },
        };
      }),
    [
      network.devices,
      stpSimulation,
      originId,
      route,
      destinationId,
      routeNodeIds,
      selectedRouterId,
      primVisitedNodeIds,
      primCurrentNodeId,
      renameDevice,
      removeDevice,
    ]
  );

  const nodes: EditorNode[] = useMemo(() => {
    if (!packetPosition) return deviceNodes;

    const packetNode: PacketFlowNode = {
      id: PACKET_NODE_ID,
      type: "packetNode",
      position: {
        x: packetPosition.x + (NODE_WIDTH - PACKET_SIZE) / 2,
        y: packetPosition.y + (NODE_HEIGHT - PACKET_SIZE) / 2,
      },
      width: PACKET_SIZE,
      height: PACKET_SIZE,
      data: {},
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      zIndex: 1000,
    };

    return [...deviceNodes, packetNode];
  }, [deviceNodes, packetPosition]);

  const linkStates = useMemo(
    () => getLinkStates(network, result, stepIndex),
    [network, result, stepIndex]
  );

  const edges: CostFlowEdge[] = useMemo(
    () =>
      network.links.map((link) => {
        const stpPorts = stpSimulation?.portsByEdge[link.id] as
          | { source?: unknown; target?: unknown }
          | undefined;

        return {
          id: link.id,
          type: "costEdge",
          source: link.source,
          target: link.target,
          style: link.status === "down"
            ? { opacity: 0.28, strokeDasharray: "6 5" }
            : undefined,
          data: {
            cost: link.cost,
            visualState: linkStates.get(link.id) ?? "neutral",
            isRoute: routeLinkIds.has(link.id),
            isTraveled: traveledLinkIds.has(link.id),

            // Indicador visual de enlaces candidatos de Prim y Kruskal.
            isPrimCandidate:
              primCandidateLinkIds.has(link.id) ||
              link.id === kruskalCurrentLinkId,

            stpSourcePort: normalizeStpPort(stpPorts?.source),
            stpTargetPort: normalizeStpPort(stpPorts?.target),
            onUpdateCost: updateLinkCost,
            onDelete: removeLink,
          },
        };
      }),
    [
      network.links,
      stpSimulation,
      linkStates,
      routeLinkIds,
      traveledLinkIds,
      primCandidateLinkIds,
      kruskalCurrentLinkId,
      updateLinkCost,
      removeLink,
    ]
  );

  const translateExtent = useMemo((): [[number, number], [number, number]] => {
    if (network.devices.length === 0) {
      return [
        [-500, -400],
        [900, 700],
      ];
    }

    const padding = 250;
    const xs = network.devices.map((d) => d.position.x);
    const ys = network.devices.map((d) => d.position.y);

    const minX = Math.min(...xs) - padding;
    const minY = Math.min(...ys) - padding;
    const maxX = Math.max(...xs) + 140 + padding;
    const maxY = Math.max(...ys) + 90 + padding;

    return [
      [minX, minY],
      [maxX, maxY],
    ];
  }, [network.devices]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<EditorNode>[]) => {
      for (const change of changes) {
        if (change.type !== "position" || !change.position) continue;
        if (change.id === PACKET_NODE_ID) continue;
        moveDevice(change.id, change.position);
      }
    },
    [moveDevice]
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;

      const rawCost = window.prompt(
        `Costo del enlace entre ${connection.source} y ${connection.target} (10G=2, 1G=4, 100M=19, 10M=100):`,
        "4"
      );

      if (rawCost === null) return;

      const parsedCost = Number(rawCost);
      addLink(connection.source, connection.target, parsedCost);
    },
    [addLink]
  );

  const handleNodeClick = useCallback(
    (_event: unknown, node: EditorNode) => {
      if (node.type !== "switchNode") return;

      // Mantiene sincronizada la selección visual con el panel de fallas.
      setSelectedNodeIds([node.id]);
      setSelectedEdgeIds([]);

      const device = network.devices.find((d) => d.id === node.id);

      if (device) selectDevice(device.id);
      if (device?.kind === "router") selectRouter(device.id);
    },
    [network.devices, selectRouter, selectDevice]
  );

  const handleEdgeClick = useCallback(
    (_event: unknown, edge: CostFlowEdge) => {
      // Un clic en un enlace lo selecciona para poder desactivarlo/restaurarlo.
      setSelectedEdgeIds([edge.id]);
      setSelectedNodeIds([]);
    },
    []
  );

  const handlePaneClick = useCallback(() => {
    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
    selectDevice(null);
  }, [selectDevice]);

  const handleSelectionChange = useCallback(
    ({ nodes: selNodes, edges: selEdges }: OnSelectionChangeParams) => {
      setSelectedNodeIds(selNodes.map((n) => n.id));
      setSelectedEdgeIds(selEdges.map((e) => e.id));
    },
    []
  );

  const handleDeleteSelected = useCallback(() => {
    for (const edgeId of selectedEdgeIds) {
      removeLink(edgeId);
    }

    for (const nodeId of selectedNodeIds) {
      removeDevice(nodeId);
    }

    setSelectedNodeIds([]);
    setSelectedEdgeIds([]);
  }, [selectedEdgeIds, selectedNodeIds, removeLink, removeDevice]);

  const hasSwitches = network.devices.some((d) => d.kind === "switch");

  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-xl">
      <EditorToolbar
        selectedNodeIds={selectedNodeIds}
        selectedEdgeIds={selectedEdgeIds}
        onDeleteSelected={handleDeleteSelected}
      />

      {(selectedNodeIds.length > 0 || selectedEdgeIds.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-700 bg-slate-900 px-3 py-2">
          <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Simulación de fallas
          </span>
          {selectedNodeIds.map((id) => {
            const device = network.devices.find((item) => item.id === id);
            if (!device) return null;
            return (
              <button
                key={`device-status-${id}`}
                type="button"
                onClick={() => toggleDeviceStatus(id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  device.status === "up"
                    ? "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/25"
                    : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/25"
                }`}
                title={`${device.status === "up" ? "Derribar" : "Restaurar"} ${device.label}`}
              >
                {device.status === "up" ? "↓ Apagar" : "↑ Restaurar"} {device.label}
                <span className="ml-1 opacity-70">({device.status.toUpperCase()})</span>
              </button>
            );
          })}
          {selectedEdgeIds.map((id) => {
            const link = network.links.find((item) => item.id === id);
            if (!link) return null;
            return (
              <button
                key={`link-status-${id}`}
                type="button"
                onClick={() => toggleLinkStatus(id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  link.status === "up"
                    ? "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/25"
                    : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/25"
                }`}
                title={`${link.status === "up" ? "Desactivar" : "Restaurar"} enlace`}
              >
                {link.status === "up" ? "↓ Desactivar enlace" : "↑ Restaurar enlace"}
                <span className="ml-1 opacity-70">({link.status.toUpperCase()})</span>
              </button>
            );
          })}
        </div>
      )}

      {failureComparison && (
        <div className="border-b border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-amber-300">
              Comparación después de la falla · {failureComparison.algorithmId.toUpperCase()}
            </div>
            <button
              type="button"
              onClick={clearFailureComparison}
              className="rounded-md px-2 py-1 text-slate-400 hover:bg-slate-700 hover:text-white"
            >
              Cerrar
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
            <span>Costo anterior: <strong>{failureComparison.previousCost}</strong></span>
            <span>Costo actual: <strong>{failureComparison.currentCost ?? "No disponible"}</strong></span>
            <span>
              Conectividad: <strong>
                {failureComparison.isConnected === null
                  ? "Sin resultado"
                  : failureComparison.isConnected ? "Conectada" : "Desconectada"}
              </strong>
            </span>
          </div>
          {failureComparison.message && (
            <p className="mt-2 text-rose-300">{failureComparison.message}</p>
          )}
          {!failureComparison.message && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div>
                <span className="font-semibold text-emerald-300">Enlaces incorporados ({failureComparison.addedLinkIds.length})</span>
                <p className="mt-1 text-slate-300">
                  {failureComparison.addedLinkIds.length
                    ? failureComparison.addedLinkIds.map((id) => {
                        const link = network.links.find((item) => item.id === id);
                        return link ? `${link.source}–${link.target}` : id;
                      }).join(", ")
                    : "Ninguno"}
                </p>
              </div>
              <div>
                <span className="font-semibold text-rose-300">Enlaces retirados ({failureComparison.removedLinkIds.length})</span>
                <p className="mt-1 text-slate-300">
                  {failureComparison.removedLinkIds.length
                    ? failureComparison.removedLinkIds.map((id) => {
                        const link = network.links.find((item) => item.id === id);
                        return link ? `${link.source}–${link.target}` : id;
                      }).join(", ")
                    : "Ninguno"}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="border-b border-slate-700 bg-slate-900/80 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-cyan-300">Fallas reproducibles (#46)</h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Programa apagados y restauraciones para reproducir una secuencia de fallas.
            </p>
          </div>
          <div className="text-xs text-slate-300">
            Tiempo: <strong className="font-mono text-cyan-300">{(failureSequenceElapsedMs / 1000).toFixed(1)} s</strong>
            <span className="ml-3">Evento: {Math.min(failureSequenceIndex, failureSequence.length)} / {failureSequence.length}</span>
          </div>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-[120px_minmax(150px,1fr)_130px_100px_auto]">
          <select
            aria-label="Tipo de elemento de falla"
            value={sequenceTargetType}
            onChange={(event) => {
              setSequenceTargetType(event.target.value as "device" | "link");
              setSequenceTargetId("");
            }}
            className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-xs text-slate-100"
          >
            <option value="link">Enlace</option>
            <option value="device">Dispositivo</option>
          </select>
          <select
            aria-label="Elemento para la secuencia"
            value={sequenceTargetId}
            onChange={(event) => setSequenceTargetId(event.target.value)}
            className="min-w-0 rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-xs text-slate-100"
          >
            {(sequenceTargetType === "device" ? network.devices : network.links).map((item) => (
              <option key={item.id} value={item.id}>
                {sequenceTargetType === "device"
                  ? (item as (typeof network.devices)[number]).label
                  : `${(item as (typeof network.links)[number]).source} – ${(item as (typeof network.links)[number]).target}`}
              </option>
            ))}
          </select>
          <select
            aria-label="Acción de falla"
            value={sequenceStatus}
            onChange={(event) => setSequenceStatus(event.target.value as "up" | "down")}
            className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-xs text-slate-100"
          >
            <option value="down">Apagar / desactivar</option>
            <option value="up">Restaurar / activar</option>
          </select>
          <input
            aria-label="Segundo de ejecución"
            type="number"
            min="0"
            step="0.5"
            value={sequenceAtSeconds}
            onChange={(event) => setSequenceAtSeconds(event.target.value)}
            className="w-full rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-xs text-slate-100"
          />
          <button
            type="button"
            disabled={!sequenceTargetId || !Number.isFinite(Number(sequenceAtSeconds)) || Number(sequenceAtSeconds) < 0}
            onClick={() => addFailureSequenceEvent({
              targetType: sequenceTargetType,
              targetId: sequenceTargetId,
              status: sequenceStatus,
              atSeconds: Number(sequenceAtSeconds),
            })}
            className="rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            + Agregar evento
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="mr-auto flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={failureSequenceRepeat}
              onChange={(event) => setFailureSequenceRepeat(event.target.checked)}
              className="accent-cyan-400"
            />
            Repetir automáticamente
          </label>
          {failureSequencePlaying ? (
            <button type="button" onClick={pauseFailureSequence} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950">
              Pausar
            </button>
          ) : (
            <button type="button" onClick={playFailureSequence} disabled={failureSequence.length === 0} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 disabled:opacity-40">
              Reproducir
            </button>
          )}
          <button type="button" onClick={resetFailureSequence} disabled={failureSequence.length === 0} className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40">
            Reiniciar
          </button>
          <button type="button" onClick={clearFailureSequence} disabled={failureSequence.length === 0 || failureSequencePlaying} className="rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs text-rose-300 disabled:opacity-40">
            Limpiar secuencia
          </button>
        </div>

        {failureSequence.length > 0 ? (
          <ol className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {failureSequence.map((event, index) => {
              const device = event.targetType === "device"
                ? network.devices.find((item) => item.id === event.targetId)
                : undefined;
              const link = event.targetType === "link"
                ? network.links.find((item) => item.id === event.targetId)
                : undefined;
              const targetLabel = device?.label ?? (link ? `${link.source}–${link.target}` : event.targetId);
              return (
                <li key={event.id} className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                  index < failureSequenceIndex ? "border-emerald-500/30 bg-emerald-500/5" : "border-slate-700 bg-slate-950/60"
                }`}>
                  <span className="min-w-0 truncate text-slate-200">
                    <strong className="text-cyan-300">{event.atSeconds.toFixed(1)}s</strong>
                    {" · "}{event.status === "down" ? "Apagar" : "Restaurar"} {targetLabel}
                    {index < failureSequenceIndex && <span className="ml-1 text-emerald-300">✓</span>}
                  </span>
                  <button
                    type="button"
                    disabled={failureSequencePlaying}
                    onClick={() => removeFailureSequenceEvent(event.id)}
                    className="shrink-0 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-800 hover:text-rose-300 disabled:opacity-30"
                    aria-label={`Eliminar evento ${index + 1}`}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-3 text-xs text-slate-500">Agrega eventos para construir una secuencia. Los tiempos se cuentan desde que pulsas Reproducir.</p>
        )}
      </div>

      <div className="relative h-[58vh] min-h-[420px] w-full bg-slate-950 sm:h-[62vh] lg:h-[62vh] lg:min-h-[480px]">
        {network.devices.length > 0 && (
          <div className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs shadow-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={runSelectedAlgorithm}
                className="rounded-lg bg-cyan-500 px-3 py-1.5 font-semibold text-slate-950 transition hover:bg-cyan-400 active:scale-95"
              >
                {analysisMode === "layer2" ? "Ejecutar MST" : "Calcular rutas"}
              </button>

              {analysisMode === "layer2" && hasSwitches && (
                <>
                  <div className="h-4 w-px bg-slate-700" />

                  <button
                    type="button"
                    onClick={runStpSimulation}
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 transition hover:bg-emerald-400 active:scale-95"
                  >
                    {stpSimulation ? "Recalcular STP" : "Simular STP"}
                  </button>

                  {stpSimulation && (
                    <>
                      <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            stpClockPlaying
                              ? "animate-ping bg-emerald-400"
                              : stpSimulation.converged
                                ? "bg-cyan-400"
                                : "bg-amber-400"
                          }`}
                        />

                        <span className="font-bold text-cyan-300">
                          {stpSimulation.clockSec.toFixed(1)}s
                        </span>
                      </div>

                      {stpClockPlaying ? (
                        <button
                          type="button"
                          onClick={pauseStpClock}
                          className="rounded-lg bg-amber-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-400"
                        >
                          Pausar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={playStpClock}
                          disabled={stpSimulation.converged}
                          className="rounded-lg bg-emerald-500/20 px-2.5 py-1 font-semibold text-emerald-300 ring-1 ring-emerald-500/50 hover:bg-emerald-500/30 disabled:opacity-40"
                        >
                          Iniciar reloj
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => stepStpClock(5)}
                        disabled={stpSimulation.converged}
                        className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                      >
                        +5s
                      </button>

                      <button
                        type="button"
                        onClick={resetStpClock}
                        className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                      >
                        0s
                      </button>

                      <select
                        aria-label="Velocidad reloj STP"
                        value={stpClockSpeed}
                        onChange={(e) => setStpClockSpeed(Number(e.target.value))}
                        className="rounded-lg border border-slate-600 bg-slate-800 px-1.5 py-1 text-slate-200"
                      >
                        <option value={1}>1x</option>
                        <option value={2}>2x</option>
                        <option value={5}>5x</option>
                        <option value={10}>10x</option>
                      </select>

                      <button
                        type="button"
                        onClick={clearStpSimulation}
                        title="Quitar overlay STP"
                        className="rounded-lg border border-slate-700 px-2 py-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        ×
                      </button>
                    </>
                  )}
                </>
              )}
            </div>

            {analysisMode === "layer2" && stpSimulation && (
              <div className="flex items-center justify-between border-t border-slate-800 pt-1.5 text-[11px]">
                <span
                  className={`font-semibold ${
                    stpSimulation.converged ? "text-emerald-300" : "text-amber-300"
                  }`}
                >
                  {stpSimulation.clockSec < 15
                    ? "BPDU activos · Listening"
                    : stpSimulation.clockSec < 30
                      ? "Aprendiendo MAC · Learning"
                      : "Convergido · Forwarding"}
                </span>

                <span className="font-mono text-slate-400">
                  {stpSimulation.activeEdgeIds.length} activos ·{" "}
                  {stpSimulation.blockedEdgeIds.length} blk
                </span>
              </div>
            )}
          </div>
        )}

        {network.devices.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center">
            <p className="text-base font-medium text-slate-300">
              El lienzo está vacío
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500 sm:text-sm">
              Toca «+ Switch» o «+ Router» arriba, o selecciona una red de ejemplo para empezar a simular.
            </p>
          </div>
        )}

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={handleNodesChange}
          onNodeClick={handleNodeClick}
          onEdgeClick={handleEdgeClick}
          onPaneClick={handlePaneClick}
          onConnect={handleConnect}
          onSelectionChange={handleSelectionChange}
          onNodesDelete={(deleted) => deleted.forEach((n) => removeDevice(n.id))}
          onEdgesDelete={(deleted) => deleted.forEach((e) => removeLink(e.id))}
          connectionMode={ConnectionMode.Loose}
          translateExtent={translateExtent}
          minZoom={0.35}
          maxZoom={2}
          fitView
          deleteKeyCode={["Backspace", "Delete"]}
          className="bg-slate-950"
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            color="#334155"
          />

          <Controls className="!border-slate-700 !bg-slate-800 !text-white [&>button]:!border-slate-700 [&>button]:!bg-slate-800 [&>button]:!fill-slate-200 hover:[&>button]:!bg-slate-700" />

          <MiniMap
            nodeColor="#22d3ee"
            nodeStrokeColor="#f8fafc"
            nodeStrokeWidth={2}
            nodeBorderRadius={6}
            maskColor="rgba(2, 6, 23, 0.35)"
            bgColor="rgba(15, 23, 42, 0.35)"
            pannable
            zoomable
            style={{ width: 180, height: 120 }}
            className="!hidden !rounded-xl !border !border-cyan-400/35 !bg-slate-900/35 backdrop-blur-md sm:!block"
          />
        </ReactFlow>
      </div>
    </section>
  );
}
