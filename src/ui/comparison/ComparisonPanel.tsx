import { useMemo, useState, type ChangeEvent } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  computeStpTopology,
  normalizeBridgePriority,
  normalizeMacAddress,
} from "../../core/algorithms/stp";
import { benchmarkNetwork } from "../../core/benchmark/benchmark";
import { createEmptyNetwork, type Network } from "../../core/model/network";
import { addDevice, addLink } from "../../core/model/networkOps";
import { countComponents } from "../../core/utils/graph";
import { useNetworkStore } from "../../store/networkStore";

const SIZE_OPTIONS = [25, 50, 100, 200, 400];
const REPETITION_OPTIONS = [5, 10, 20];
const STP_LINK_COSTS = [2, 4, 19, 100];

const formatMs = (ms: number) => (ms < 0.01 ? "<0.01" : ms.toFixed(3));

interface SizeRow {
  switches: number;
  links: number;
  primMs: number;
  kruskalMs: number;
  stpMs: number;
  primCost: number;
  kruskalCost: number;
  stpCost: number;
}

interface CurrentComparisonRow {
  id: string;
  name: string;
  totalCost: number;
  activeLinks: number;
  blockedLinks: number;
  averageMs: number;
  criterion: string;
}

function buildRandomSwitchNetwork(switchCount: number): Network {
  let network = createEmptyNetwork();
  const ids: string[] = [];

  for (let i = 0; i < switchCount; i++) {
    const res = addDevice(network, { kind: "switch" });
    network = res.network;
    if (res.createdId) ids.push(res.createdId);
  }

  const edgeKeys = new Set<string>();
  const randomCost = () => STP_LINK_COSTS[Math.floor(Math.random() * STP_LINK_COSTS.length)];

  // Garantizar conectividad (árbol base)
  for (let i = 1; i < ids.length; i++) {
    const parentIdx = Math.floor(Math.random() * i);
    const a = ids[parentIdx];
    const b = ids[i];
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    edgeKeys.add(key);
    network = addLink(network, a, b, randomCost()).network;
  }

  // Agregar enlaces redundantes para formar bucles (~4 * N - 1 enlaces)
  const targetLinks = Math.min(ids.length * 4 - 1, (ids.length * (ids.length - 1)) / 2);
  let attempts = 0;
  while (edgeKeys.size < targetLinks && attempts < targetLinks * 6) {
    attempts++;
    const i = Math.floor(Math.random() * ids.length);
    const j = Math.floor(Math.random() * ids.length);
    if (i === j) continue;
    const a = ids[i];
    const b = ids[j];
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);
    network = addLink(network, a, b, randomCost()).network;
  }

  return network;
}

function benchmarkStpOnNetwork(
  network: Network,
  repetitions: number,
  disabledLinkIds: string[] = []
) {
  const switches = network.devices.filter((d) => d.kind === "switch");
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

  const t0 = performance.now();
  let lastResult = computeStpTopology(stpSwitches, stpLinks);
  for (let i = 1; i < repetitions; i++) {
    lastResult = computeStpTopology(stpSwitches, stpLinks);
  }
  const averageMs = (performance.now() - t0) / repetitions;

  return { result: lastResult, averageMs };
}

export function ComparisonPanel() {
  const network = useNetworkStore((s) => s.network);
  const startNodeId = useNetworkStore((s) => s.startNodeId);
  const disabledLinkIds = useNetworkStore((s) => s.disabledLinkIds);

  const [repetitions, setRepetitions] = useState(10);
  const [sizes, setSizes] = useState<number[]>([25, 50, 100]);
  const [currentRows, setCurrentRows] = useState<CurrentComparisonRow[] | null>(null);
  const [rootBridgeSummary, setRootBridgeSummary] = useState<string | null>(null);
  const [sizeRows, setSizeRows] = useState<SizeRow[] | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDisconnected = useMemo(() => countComponents(network) > 1, [network]);

  const onRepetitions = (e: ChangeEvent<HTMLSelectElement>) => {
    setRepetitions(Number(e.target.value));
  };

  const toggleSize = (size: number) => {
    setSizes((current) =>
      current.includes(size) ? current.filter((s) => s !== size) : [...current, size]
    );
  };

  const compareCurrent = () => {
    setError(null);
    setRootBridgeSummary(null);
    try {
      const mstRows = benchmarkNetwork(
        network,
        repetitions,
        undefined,
        undefined,
        startNodeId ?? undefined
      );

      const totalLinks = network.links.length;
      const mapped: CurrentComparisonRow[] = mstRows.map((row) => ({
        id: row.algorithmId,
        name: row.algorithmName,
        totalCost: row.totalCost,
        activeLinks: row.selectedLinks,
        blockedLinks: Math.max(0, totalLinks - row.selectedLinks),
        averageMs: row.averageMs,
        criterion:
          row.algorithmId === "prim"
            ? "Árbol generador mínimo (expansión voraz)"
            : "Árbol generador mínimo (orden global de aristas)",
      }));

      const switches = network.devices.filter((d) => d.kind === "switch");
      if (switches.length > 0) {
        const { result: stpRes, averageMs } = benchmarkStpOnNetwork(
          network,
          repetitions,
          disabledLinkIds
        );

        const rootSw = stpRes.switches[stpRes.rootSwitchId];
        setRootBridgeSummary(
          rootSw ? `${rootSw.label} (BID ${rootSw.bridgeId})` : stpRes.rootBridgeId
        );

        mapped.push({
          id: "stp",
          name: "STP (802.1D)",
          totalCost: stpRes.totalActiveCost,
          activeLinks: stpRes.activeEdgeIds.length,
          blockedLinks: stpRes.blockedEdgeIds.length,
          averageMs,
          criterion: "Caminos más cortos al Root Bridge (BID)",
        });
      }

      setCurrentRows(mapped);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo comparar la red actual.");
    }
  };

  const compareSizes = () => {
    if (sizes.length === 0) {
      setError("Elige al menos un tamaño de red.");
      return;
    }
    setError(null);
    setRunning(true);
    setTimeout(() => {
      try {
        const sortedSizes = [...sizes].sort((a, b) => a - b);
        const rows: SizeRow[] = sortedSizes.map((size) => {
          const sampleNet = buildRandomSwitchNetwork(size);
          const mst = benchmarkNetwork(sampleNet, repetitions);
          const prim = mst.find((r) => r.algorithmId === "prim")!;
          const kruskal = mst.find((r) => r.algorithmId === "kruskal")!;
          const stp = benchmarkStpOnNetwork(sampleNet, repetitions);

          return {
            switches: size,
            links: sampleNet.links.length,
            primMs: prim.averageMs,
            kruskalMs: kruskal.averageMs,
            stpMs: stp.averageMs,
            primCost: prim.totalCost,
            kruskalCost: kruskal.totalCost,
            stpCost: stp.result.totalActiveCost,
          };
        });
        setSizeRows(rows);
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudo ejecutar la comparación.");
      } finally {
        setRunning(false);
      }
    }, 30);
  };

  const cellClass = "px-2 py-1 text-right";

  return (
    <section className="rounded-xl border border-slate-700 bg-slate-800 p-4 shadow-lg">
      <h2 className="mb-3 text-lg font-semibold text-cyan-400">
        Comparación STP vs Prim vs Kruskal
      </h2>

      <div className="mb-4 flex items-center gap-2">
        <label className="text-sm text-slate-300" htmlFor="repetitions-select">
          Muestras por medición
        </label>
        <select
          id="repetitions-select"
          value={repetitions}
          onChange={onRepetitions}
          className="rounded-lg border border-slate-600 bg-slate-900 px-2 py-1 text-white focus:border-cyan-400 focus:outline-none"
        >
          {REPETITION_OPTIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>

      <h3 className="mb-2 text-sm font-semibold text-slate-200">Sobre la red actual</h3>
      <button
        type="button"
        onClick={compareCurrent}
        disabled={network.devices.length === 0}
        className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-900 transition hover:bg-cyan-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Comparar STP, Prim y Kruskal
      </button>

      {currentRows && (
        <div className="mt-3 overflow-x-auto">
          {rootBridgeSummary && (
            <p className="mb-2 text-xs text-emerald-300">
              Root Bridge elegido por STP:{" "}
              <span className="font-mono font-semibold">{rootBridgeSummary}</span>
            </p>
          )}
          <table className="w-full text-sm text-slate-300">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="px-2 py-1 text-left">Algoritmo</th>
                <th className={cellClass}>Costo total</th>
                <th className={cellClass}>Activos</th>
                <th className={cellClass}>Bloq./Desc.</th>
                <th className={cellClass}>Tiempo (ms)</th>
                <th className="px-2 py-1 text-left">Criterio</th>
              </tr>
            </thead>
            <tbody>
              {currentRows.map((row) => (
                <tr key={row.id} className="border-t border-slate-700">
                  <td className="px-2 py-1 font-medium text-white">{row.name}</td>
                  <td className={cellClass}>{row.totalCost}</td>
                  <td className={cellClass}>{row.activeLinks}</td>
                  <td className={cellClass}>{row.blockedLinks}</td>
                  <td className={cellClass}>{formatMs(row.averageMs)}</td>
                  <td className="px-2 py-1 text-xs text-slate-400">{row.criterion}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-slate-400">
            Nota: Prim y Kruskal minimizan el peso total global del árbol; STP optimiza el camino
            hacia el Root Bridge según prioridad y MAC, por lo que su costo total puede ser mayor o
            igual al MST.
          </p>
          {isDisconnected && (
            <p className="mt-1 text-xs text-amber-300">
              La red está desconectada: Prim y STP solo cubren la componente conectada a su nodo
              inicial / Root Bridge.
            </p>
          )}
        </div>
      )}

      <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-200">
        Redes aleatorias de distintos tamaños (STP vs Prim vs Kruskal)
      </h3>
      <div className="mb-3 flex flex-wrap gap-2">
        {SIZE_OPTIONS.map((size) => (
          <button
            key={size}
            type="button"
            aria-pressed={sizes.includes(size)}
            onClick={() => toggleSize(size)}
            className={`rounded-full border px-3 py-1 text-sm transition ${
              sizes.includes(size)
                ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                : "border-slate-600 text-slate-400 hover:bg-slate-700"
            }`}
          >
            {size} switches
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={compareSizes}
        disabled={running}
        className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-900 transition hover:bg-cyan-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {running ? "Ejecutando…" : "Ejecutar comparación"}
      </button>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-950 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}

      {sizeRows && sizeRows.length > 0 && (
        <>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm text-slate-300">
              <thead className="text-xs uppercase text-slate-500">
                <tr>
                  <th className={cellClass}>Switches</th>
                  <th className={cellClass}>Enlaces</th>
                  <th className={cellClass}>Prim (ms)</th>
                  <th className={cellClass}>Kruskal (ms)</th>
                  <th className={cellClass}>STP (ms)</th>
                  <th className={cellClass}>Costo MST</th>
                  <th className={cellClass}>Costo STP</th>
                </tr>
              </thead>
              <tbody>
                {sizeRows.map((row) => (
                  <tr key={row.switches} className="border-t border-slate-700">
                    <td className={cellClass}>{row.switches}</td>
                    <td className={cellClass}>{row.links}</td>
                    <td className={cellClass}>{formatMs(row.primMs)}</td>
                    <td className={cellClass}>{formatMs(row.kruskalMs)}</td>
                    <td className={cellClass}>{formatMs(row.stpMs)}</td>
                    <td className={cellClass}>{row.kruskalCost}</td>
                    <td className={cellClass}>{row.stpCost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sizeRows} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                <XAxis
                  dataKey="switches"
                  stroke="#94a3b8"
                  label={{ value: "Switches", position: "insideBottom", offset: -4, fill: "#94a3b8" }}
                />
                <YAxis stroke="#94a3b8" unit=" ms" />
                <Tooltip
                  contentStyle={{ background: "#0f172a", border: "1px solid #334155" }}
                  formatter={(value: unknown) => `${Number(value).toFixed(3)} ms`}
                />
                <Legend />
                <Line type="monotone" dataKey="primMs" name="Prim" stroke="#22d3ee" strokeWidth={2} />
                <Line type="monotone" dataKey="kruskalMs" name="Kruskal" stroke="#fbbf24" strokeWidth={2} />
                <Line type="monotone" dataKey="stpMs" name="STP (802.1D)" stroke="#10b981" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </section>
  );
}