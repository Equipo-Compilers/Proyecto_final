
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { ALGORITHMS } from "../../core/algorithms/registry";
import type { AlgorithmResult } from "../../core/model/algorithmResult";
import type { BellmanFordRound } from "../../core/model/bellmanFordModel";
import type { Link, Network } from "../../core/model/network";
import { networkForLayer } from "../../core/utils/layers";
import { pathTo } from "../../core/utils/routing";
import { validateResult, validateRouting } from "../../core/validation/validator";
import { useNetworkStore } from "../../store/networkStore";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-900 p-3">
      <div className="text-xs uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div className="text-xl font-semibold text-white">{value}</div>
    </div>
  );
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  return (
    <li className={ok ? "text-emerald-400" : "text-rose-400"}>
      {ok ? "✓" : "✗"} {text}
    </li>
  );
}

interface BodyProps {
  network: Network;
  result: AlgorithmResult;
  stepIndex: number | null;
  labelOf: Map<string, string>;
  linkById: Map<string, Link>;
  destinationId: string | null;
}

/** Obtiene los componentes conexos usando únicamente dispositivos y enlaces UP. */
function getNetworkComponents(network: Network): string[][] {
  const activeDevices = network.devices.filter((device) => device.status !== "down");
  const activeIds = new Set(activeDevices.map((device) => device.id));
  const adjacency = new Map<string, string[]>();

  for (const device of activeDevices) adjacency.set(device.id, []);

  for (const link of network.links) {
    if (link.status === "down") continue;
    if (!activeIds.has(link.source) || !activeIds.has(link.target)) continue;
    adjacency.get(link.source)?.push(link.target);
    adjacency.get(link.target)?.push(link.source);
  }

  const visited = new Set<string>();
  const components: string[][] = [];

  for (const device of activeDevices) {
    if (visited.has(device.id)) continue;

    const component: string[] = [];
    const queue = [device.id];
    visited.add(device.id);

    while (queue.length > 0) {
      const current = queue.shift()!;
      component.push(current);

      for (const neighbor of adjacency.get(current) ?? []) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }

    components.push(component);
  }

  return components;
}

function NetworkComponentsNotice({
  network,
  labelOf,
}: {
  network: Network;
  labelOf: Map<string, string>;
}) {
  const components = getNetworkComponents(network);
  if (components.length <= 1) return null;

  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border border-amber-500/50 bg-amber-950/70 p-3 text-sm text-amber-200"
    >
      <strong>Red dividida en {components.length} componentes:</strong>
      <ul className="mt-2 space-y-1">
        {components.map((component, index) => (
          <li key={`${index}-${component.join("-")}`}>
            <span className="font-semibold">Grupo {index + 1}:</span>{" "}
            {component.map((id) => labelOf.get(id) ?? id).join(", ")}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StepNote({
  result,
  stepIndex,
}: {
  result: AlgorithmResult;
  stepIndex: number | null;
}) {
  const step =
    stepIndex !== null && stepIndex >= 0
      ? result.steps[stepIndex]
      : undefined;

  if (!step) return null;

  return (
    <div className="mt-4 rounded-lg border border-cyan-500/40 bg-slate-900 p-3 text-sm text-slate-200">
      <span className="font-semibold text-cyan-300">
        Paso {(stepIndex ?? 0) + 1} de {result.steps.length}:
      </span>{" "}
      {step.explanation}
    </div>
  );
}

/* =========================================================
   REPRODUCCIÓN PASO A PASO PARA PRIM Y KRUSKAL
========================================================= */

function AlgorithmPlayback({
  result,
  stepIndex,
}: {
  result: AlgorithmResult;
  stepIndex: number | null;
}) {
  const [isPlaying, setIsPlaying] = useState(false);

  const startSteps = useNetworkStore((s) => s.startSteps);
  const nextStep = useNetworkStore((s) => s.nextStep);
  const previousStep = useNetworkStore((s) => s.previousStep);

  const totalSteps = result.steps.length;

  const isAtEnd =
    stepIndex !== null && stepIndex >= totalSteps - 1;

  const isAtStart =
    stepIndex === null || stepIndex <= -1;

  useEffect(() => {
    if (!isPlaying || totalSteps === 0) return;

    const timer = window.setTimeout(() => {
      if (stepIndex !== null && stepIndex >= totalSteps - 1) {
        setIsPlaying(false);
        return;
      }

      nextStep();
    }, 900);

    return () => window.clearTimeout(timer);
  }, [isPlaying, stepIndex, totalSteps, nextStep]);

  const handlePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }

    if (stepIndex === null || isAtEnd) {
      startSteps();
    }

    setIsPlaying(true);
  };

  const handlePrevious = () => {
    setIsPlaying(false);
    previousStep();
  };

  const handleNext = () => {
    setIsPlaying(false);
    nextStep();
  };

  const handleRestart = () => {
    setIsPlaying(false);
    startSteps();
  };

  const progress =
    stepIndex !== null && stepIndex >= 0 && totalSteps > 0
      ? ((stepIndex + 1) / totalSteps) * 100
      : 0;

  return (
    <div className="mb-4 rounded-lg border border-cyan-500/40 bg-slate-900 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-cyan-300">
          Simulación paso a paso
        </h3>

        <span className="text-xs text-slate-400">
          {stepIndex !== null && stepIndex >= 0
            ? `Paso ${stepIndex + 1} de ${totalSteps}`
            : "Listo para comenzar"}
        </span>
      </div>

      {totalSteps === 0 ? (
        <p className="text-sm text-amber-300">
          No hay pasos disponibles para reproducir.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handlePlay}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              {isPlaying ? "⏸ Pausar" : "▶ Reproducir"}
            </button>

            <button
              type="button"
              onClick={handlePrevious}
              disabled={isAtStart}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← Anterior
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={isAtEnd}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Siguiente →
            </button>

            <button
              type="button"
              onClick={handleRestart}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-white transition hover:bg-slate-800"
            >
              ↺ Reiniciar
            </button>
          </div>

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-700">
            <div
              className="h-full rounded-full bg-cyan-400 transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>

          <p className="mt-2 text-xs text-slate-400">
            {result.algorithmId === "kruskal"
              ? "Kruskal evalúa los enlaces de menor a mayor costo y acepta los que no forman ciclos."
              : "Prim selecciona progresivamente los enlaces de menor costo que permiten expandir el árbol sin formar ciclos."}
          </p>
        </>
      )}
    </div>
  );
}


/* =========================================================
   REPRODUCCIÓN DE BELLMAN-FORD POR RONDAS
========================================================= */

function BellmanFordRoundsPlayback({
  result,
  stepIndex,
  labelOf,
  linkById,
}: {
  result: AlgorithmResult;
  stepIndex: number | null;
  labelOf: Map<string, string>;
  linkById: Map<string, Link>;
}) {
  const [isPlaying, setIsPlaying] = useState(false);
  const startSteps = useNetworkStore((s) => s.startSteps);
  const nextStep = useNetworkStore((s) => s.nextStep);
  const previousStep = useNetworkStore((s) => s.previousStep);

  const rounds: BellmanFordRound[] = result.bellmanFordRounds ?? [];
  const totalRounds = rounds.length;
  const currentRoundIndex =
    stepIndex !== null && stepIndex >= 0 ? Math.min(stepIndex, totalRounds - 1) : -1;
  const currentRound = currentRoundIndex >= 0 ? rounds[currentRoundIndex] : undefined;
  const previousDistances =
    currentRoundIndex > 0
      ? rounds[currentRoundIndex - 1].distances
      : Object.fromEntries(
          Object.keys(rounds[0]?.distances ?? result.routing?.distances ?? {}).map((id) => [
            id,
            id === result.routing?.sourceId ? 0 : null,
          ])
        );

  const isAtStart = currentRoundIndex < 0;
  const isAtEnd = totalRounds === 0 || currentRoundIndex >= totalRounds - 1;

  useEffect(() => {
    if (!isPlaying || totalRounds === 0) return;
    const timer = window.setTimeout(() => {
      if (stepIndex !== null && stepIndex >= totalRounds - 1) {
        setIsPlaying(false);
        return;
      }
      nextStep();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isPlaying, stepIndex, totalRounds, nextStep]);

  const handlePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (stepIndex === null || isAtEnd) startSteps();
    setIsPlaying(true);
  };
  const handlePrevious = () => {
    setIsPlaying(false);
    previousStep();
  };
  const handleNext = () => {
    setIsPlaying(false);
    nextStep();
  };
  const handleRestart = () => {
    setIsPlaying(false);
    startSteps();
  };

  const progress =
    currentRoundIndex >= 0 && totalRounds > 0
      ? ((currentRoundIndex + 1) / totalRounds) * 100
      : 0;

  const distanceRows = Object.entries(currentRound?.distances ?? result.routing?.distances ?? {});
  const fmt = (value: number | null | undefined) =>
    value == null ? "∞" : String(value);

  return (
    <div className="mb-4 rounded-lg border border-cyan-500/40 bg-slate-900 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-cyan-300">Bellman-Ford: simulación por rondas</h3>
        <span className="text-xs text-slate-400">
          {currentRound
            ? `Ronda ${currentRound.round} de ${totalRounds}`
            : `Listo para comenzar · ${totalRounds} rondas`}
        </span>
      </div>

      {totalRounds === 0 ? (
        <p className="text-sm text-amber-300">No hay rondas registradas para reproducir.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handlePlay}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400">
              {isPlaying ? "⏸ Pausar" : "▶ Reproducir"}
            </button>
            <button type="button" onClick={handlePrevious} disabled={isAtStart}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40">
              ← Anterior
            </button>
            <button type="button" onClick={handleNext} disabled={isAtEnd}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40">
              Siguiente →
            </button>
            <button type="button" onClick={handleRestart}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-white transition hover:bg-slate-800">
              ↺ Reiniciar
            </button>
          </div>

          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-700">
            <div className="h-full rounded-full bg-cyan-400 transition-all duration-300"
              style={{ width: `${progress}%` }} />
          </div>

          {currentRound ? (
            <>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-lg bg-slate-800 p-2">
                  <div className="text-xs text-slate-400">Relajaciones revisadas</div>
                  <div className="text-lg font-semibold text-white">{currentRound.relaxations.length}</div>
                </div>
                <div className="rounded-lg bg-slate-800 p-2">
                  <div className="text-xs text-slate-400">Distancias mejoradas</div>
                  <div className="text-lg font-semibold text-emerald-300">{currentRound.improvedCount}</div>
                </div>
                <div className="rounded-lg bg-slate-800 p-2">
                  <div className="text-xs text-slate-400">Estado</div>
                  <div className="text-lg font-semibold text-white">
                    {currentRound.improvedCount === 0 ? "Estable" : "Actualizando"}
                  </div>
                </div>
              </div>

              <p className="mt-3 text-sm text-slate-200">{currentRound.explanation}</p>

              <h4 className="mb-1 mt-4 text-sm font-semibold text-slate-200">
                Distancias después de la ronda {currentRound.round}
              </h4>
              <div className="max-h-48 overflow-auto">
                <table className="w-full text-sm text-slate-300">
                  <thead className="text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-2 py-1 text-left">Router</th>
                      <th className="px-2 py-1 text-right">Antes</th>
                      <th className="px-2 py-1 text-right">Después</th>
                      <th className="px-2 py-1 text-center">Cambio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {distanceRows.map(([id, distance]) => {
                      const before = previousDistances[id] ?? null;
                      const after = distance ?? null;
                      const changed = before !== after;
                      return (
                        <tr key={id} className="border-t border-slate-700">
                          <td className="px-2 py-1 font-medium text-white">{labelOf.get(id) ?? id}</td>
                          <td className="px-2 py-1 text-right">{fmt(before)}</td>
                          <td className="px-2 py-1 text-right">{fmt(after)}</td>
                          <td className={`px-2 py-1 text-center ${changed ? "text-emerald-300" : "text-slate-500"}`}>
                            {changed ? "↑ Mejoró" : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <h4 className="mb-1 mt-4 text-sm font-semibold text-slate-200">
                Enlaces evaluados en esta ronda
              </h4>
              <div className="max-h-56 space-y-2 overflow-auto">
                {currentRound.relaxations.map((relaxation, index) => {
                  const link = [...linkById.values()].find((candidate) =>
                    (candidate.source === relaxation.edge.source && candidate.target === relaxation.edge.target) ||
                    (candidate.source === relaxation.edge.target && candidate.target === relaxation.edge.source)
                  );
                  const endpoints = link
                    ? `${labelOf.get(link.source) ?? link.source} – ${labelOf.get(link.target) ?? link.target}`
                    : `${labelOf.get(relaxation.from) ?? relaxation.from} → ${labelOf.get(relaxation.to) ?? relaxation.to}`;
                  return (
                    <div key={`${currentRound.round}-${index}`}
                      className={`rounded-lg border p-2 text-sm ${
                        relaxation.improved
                          ? "border-emerald-500/40 bg-emerald-950/30"
                          : "border-slate-700 bg-slate-800/70"
                      }`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-white">{endpoints}</span>
                        <span className={relaxation.improved ? "text-emerald-300" : "text-slate-400"}>
                          {relaxation.improved ? "✓ Distancia actualizada" : "Sin cambio"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-300">
                        {labelOf.get(relaxation.from) ?? relaxation.from} → {labelOf.get(relaxation.to) ?? relaxation.to}
                        {" · "}Anterior: {fmt(relaxation.previousDistance)}
                        {" · "}Nueva: {fmt(relaxation.newDistance)}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">{relaxation.explanation}</p>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-slate-400">
              Presiona reproducir o siguiente para iniciar con las distancias iniciales: origen = 0 y los demás routers = ∞.
            </p>
          )}
          <p className="mt-3 text-xs text-slate-400">
            Cada paso representa un barrido completo de los enlaces. La simulación termina cuando una ronda ya no mejora ninguna distancia o cuando se alcanza el límite de rondas.
          </p>
        </>
      )}
    </div>
  );
}

/* =========================================================
   RESULTADOS DE PRIM Y KRUSKAL
========================================================= */

function SpanningBody({
  network,
  result,
  stepIndex,
  labelOf,
  linkById,
}: BodyProps) {
  const report = useMemo(
    () => validateResult(network, result),
    [network, result],
  );

  const describe = (linkId: string): string => {
    const link = linkById.get(linkId);

    if (!link) return linkId;

    const a = labelOf.get(link.source) ?? link.source;
    const b = labelOf.get(link.target) ?? link.target;

    return `${a} – ${b} (costo ${link.cost})`;
  };

  return (
    <>
      {!result.isConnected && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-500/50 bg-amber-950 p-3 text-sm text-amber-200"
        >
          <strong>La red no está conectada:</strong> hay{" "}
          {result.componentCount} grupos de switches aislados entre sí.{" "}
          {result.algorithmId === "kruskal"
            ? "Kruskal devuelve un bosque de expansión (un árbol por cada grupo), no un único árbol."
            : `Prim solo recorre el grupo del switch inicial (${
                labelOf.get(result.startNodeId ?? "") ?? "el primero"
              }); los demás switches quedan sin cubrir.`}
        </div>
      )}

      <NetworkComponentsNotice network={network} labelOf={labelOf} />

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Costo total" value={String(result.totalCost)} />

        <Stat
          label="Enlaces elegidos"
          value={`${result.selectedLinkIds.length} de ${network.links.length}`}
        />

        <Stat
          label="Descartados"
          value={String(result.discardedLinkIds.length)}
        />

        <Stat
          label="Grupos de la red"
          value={String(result.componentCount)}
        />
      </div>

      <ul className="mt-4 space-y-1 text-sm">
        <Check ok={!report.hasCycles} text="Sin ciclos" />

        <Check
          ok={report.edgeCountOk}
          text={`Cantidad de enlaces correcta (${report.actualEdges} de ${report.expectedEdges} esperados)`}
        />

        <Check
          ok={report.coversNetwork}
          text={
            result.isConnected
              ? "Todos los switches quedan conectados"
              : "Cubre todos los grupos de la red"
          }
        />
      </ul>

      {(result.algorithmId === "prim" ||
        result.algorithmId === "kruskal") && (
        <AlgorithmPlayback result={result} stepIndex={stepIndex} />
      )}

      <StepNote result={result} stepIndex={stepIndex} />

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="mb-1 text-sm font-semibold text-emerald-400">
            Seleccionados ({result.selectedLinkIds.length})
          </h3>

          <ul className="max-h-48 space-y-1 overflow-auto text-sm text-slate-300">
            {result.selectedLinkIds.map((id) => (
              <li key={id}>{describe(id)}</li>
            ))}

            {result.selectedLinkIds.length === 0 && (
              <li className="text-slate-500">Ninguno</li>
            )}
          </ul>
        </div>

        <div>
          <h3 className="mb-1 text-sm font-semibold text-rose-400">
            Descartados ({result.discardedLinkIds.length})
          </h3>

          <ul className="max-h-48 space-y-1 overflow-auto text-sm text-slate-300">
            {result.discardedLinkIds.map((id) => (
              <li key={id}>{describe(id)}</li>
            ))}

            {result.discardedLinkIds.length === 0 && (
              <li className="text-slate-500">Ninguno</li>
            )}
          </ul>
        </div>
      </div>
    </>
  );
}

/* =========================================================
   RESULTADOS DE ALGORITMOS DE ENRUTAMIENTO
========================================================= */

function RoutingBody({
  network,
  result,
  stepIndex,
  labelOf,
  linkById,
  destinationId,
}: BodyProps) {
  const routing = result.routing;

  const problems = useMemo(
    () => validateRouting(network, result),
    [network, result],
  );

  const report = useMemo(
    () => validateResult(network, result),
    [network, result],
  );

  if (!routing) return null;

  const rows = network.devices.map((device) => {
    const distance = routing.distances[device.id] ?? null;
    const path = pathTo(routing, device.id);

    return { device, distance, path };
  });

  const reachable = rows.filter((r) => r.distance !== null);

  const farthest = reachable.reduce(
    (max, r) => Math.max(max, r.distance ?? 0),
    0,
  );

  const unreachable = rows.filter((r) => r.distance === null);

  const sourceLabel =
    labelOf.get(routing.sourceId) ?? routing.sourceId;

  return (
    <>
      {!result.isConnected && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-amber-500/50 bg-amber-950 p-3 text-sm text-amber-200"
        >
          <strong>La red no está conectada:</strong> hay{" "}
          {result.componentCount} grupos de routers aislados entre sí.
          Desde {sourceLabel} no se puede llegar a:{" "}
          {unreachable.map((r) => r.device.label).join(", ")}.
        </div>
      )}

      <NetworkComponentsNotice network={network} labelOf={labelOf} />

      {destinationId && routing.distances[destinationId] == null && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-rose-500/60 bg-rose-950/70 p-3 text-sm text-rose-200"
        >
          <strong>Destino inalcanzable:</strong>{" "}
          No existe una ruta desde {sourceLabel} hasta{" "}
          {labelOf.get(destinationId) ?? destinationId}. La conexión está
          interrumpida o el destino pertenece a otro componente de la red.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Router de origen" value={sourceLabel} />

        <Stat
          label="Alcanzables"
          value={`${reachable.length} de ${rows.length}`}
        />

        <Stat label="Distancia máxima" value={String(farthest)} />

        <Stat
          label="Enlaces del árbol"
          value={String(result.selectedLinkIds.length)}
        />
      </div>

      <ul className="mt-4 space-y-1 text-sm">
        <Check
          ok={problems.length === 0}
          text="Distancias óptimas (ninguna ruta las mejora)"
        />

        <Check
          ok={!report.hasCycles}
          text="El árbol de rutas no tiene ciclos"
        />
      </ul>

      {problems.length > 0 && (
        <p className="mt-2 text-xs text-rose-300">
          {problems[0]}
        </p>
      )}

      {result.algorithmId === "bellmanFord" && (
        <BellmanFordRoundsPlayback
          result={result}
          stepIndex={stepIndex}
          labelOf={labelOf}
          linkById={linkById}
        />
      )}

      {result.algorithmId !== "bellmanFord" && (
        <StepNote result={result} stepIndex={stepIndex} />
      )}

      <h3 className="mb-1 mt-4 text-sm font-semibold text-slate-200">
        Rutas más cortas desde {sourceLabel}
      </h3>

      <div className="max-h-64 overflow-auto">
        <table className="w-full text-sm text-slate-300">
          <thead className="text-xs uppercase text-slate-500">
            <tr>
              <th className="px-2 py-1 text-left">Destino</th>
              <th className="px-2 py-1 text-right">Distancia</th>
              <th className="px-2 py-1 text-left">Camino</th>
            </tr>
          </thead>

          <tbody>
            {rows.map(({ device, distance, path }) => (
              <tr
                key={device.id}
                className="border-t border-slate-700"
              >
                <td className="px-2 py-1 font-medium text-white">
                  {device.label}
                </td>

                <td className="px-2 py-1 text-right">
                  {distance === null ? "∞" : distance}
                </td>

                <td className="px-2 py-1">
                  {path ? (
                    path
                      .map((id) => labelOf.get(id) ?? id)
                      .join(" → ")
                  ) : (
                    <span className="text-rose-400">
                      Inalcanzable
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* =========================================================
   PANEL PRINCIPAL
========================================================= */

export function ResultsPanel() {
  const network = useNetworkStore((s) => s.network);
  const result = useNetworkStore((s) => s.result);
  const stepIndex = useNetworkStore((s) => s.stepIndex);
  const mode = useNetworkStore((s) => s.analysisMode);
  const destinationId = useNetworkStore((s) => s.destinationId);

  const labelOf = useMemo(
    () => new Map(network.devices.map((d) => [d.id, d.label])),
    [network.devices],
  );

  const linkById = useMemo(
    () => new Map(network.links.map((l) => [l.id, l])),
    [network.links],
  );

  let content: ReactNode;

  if (network.devices.length === 0) {
    content = (
      <p className="text-sm text-slate-400">
        Todavía no hay una red. Crea dispositivos y enlaces, o carga un
        ejemplo.
      </p>
    );
  } else if (!result) {
    content = (
      <p className="text-sm text-slate-400">
        {mode === "layer3"
          ? "Ejecuta el algoritmo para ver aquí las distancias y los caminos más cortos."
          : "Ejecuta un algoritmo para ver aquí los resultados."}
      </p>
    );
  } else {
    const definition = ALGORITHMS[result.algorithmId];
    const analyzed = networkForLayer(network, definition.layer);

    const body: BodyProps = {
      network: analyzed,
      result,
      stepIndex,
      labelOf,
      linkById,
      destinationId,
    };

    content = (
      <>
        <p className="mb-3 text-sm text-slate-400">
          Resultado de{" "}
          <span className="font-semibold text-cyan-300">
            {definition.name}
          </span>
        </p>

        {result.routing ? (
          <RoutingBody {...body} />
        ) : (
          <SpanningBody {...body} />
        )}
      </>
    );
  }

  return (
    <section className="rounded-xl border border-slate-700 bg-slate-800 p-4 shadow-lg">
      <h2 className="mb-3 text-lg font-semibold text-cyan-400">
        Resultados
      </h2>

      {content}
    </section>
  );
}
