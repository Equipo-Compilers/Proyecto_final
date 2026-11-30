import { useEffect, useMemo, useState } from "react";

import { normalizeBridgePriority, normalizeMacAddress } from "../../core/algorithms/stp";
import { runAlgorithm } from "../../core/algorithms/registry";
import { buildRouteEntries } from "../../core/vendors/routeAdapter";
import { buildStpInputs, buildStpView, effectiveMac } from "../../core/vendors/stpAdapter";
import { buildEffectiveNetwork, useNetworkStore } from "../../store/networkStore";
import { DevicePanel } from "../vendor/DevicePanel";

const PRIORITY_OPTIONS = Array.from({ length: 16 }, (_, i) => i * 4096);
const BANDWIDTH_OPTIONS = [
  { label: "10 Mbps (Costo 100)", mbps: 10, cost: 100 },
  { label: "100 Mbps (Costo 19)", mbps: 100, cost: 19 },
  { label: "1 Gbps (Costo 4)", mbps: 1000, cost: 4 },
  { label: "10 Gbps (Costo 2)", mbps: 10000, cost: 2 },
];

const MAC_REGEX = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$|^[0-9A-Fa-f]{12}$/;

export function DeviceProfilePanel() {
  const devices = useNetworkStore((s) => s.network.devices);
  const links = useNetworkStore((s) => s.network.links);
  const selectedDeviceId = useNetworkStore((s) => s.selectedDeviceId);
  const updateDevice = useNetworkStore((s) => s.updateDevice);
  const setLinkBandwidth = useNetworkStore((s) => s.setLinkBandwidth);
  const toggleLinkEnabled = useNetworkStore((s) => s.toggleLinkEnabled);
  const disabledLinkIds = useNetworkStore((s) => s.disabledLinkIds);
  const stpFailoverEstimates = useNetworkStore((s) => s.stpFailoverEstimates);

  const stpSimulation = useNetworkStore((s) => s.stpSimulation);
  const stpTimers = useNetworkStore((s) => s.stpTimers);
  const stpClockPlaying = useNetworkStore((s) => s.stpClockPlaying);
  const stpClockSpeed = useNetworkStore((s) => s.stpClockSpeed);

  const runStpSimulation = useNetworkStore((s) => s.runStpSimulation);
  const clearStpSimulation = useNetworkStore((s) => s.clearStpSimulation);
  const setStpTimers = useNetworkStore((s) => s.setStpTimers);
  const playStpClock = useNetworkStore((s) => s.playStpClock);
  const pauseStpClock = useNetworkStore((s) => s.pauseStpClock);
  const stepStpClock = useNetworkStore((s) => s.stepStpClock);
  const resetStpClock = useNetworkStore((s) => s.resetStpClock);
  const setStpClockSpeed = useNetworkStore((s) => s.setStpClockSpeed);

  const selected = devices.find((d) => d.id === selectedDeviceId);
  // Posición entre los switches: misma regla de MAC de respaldo que usa el store.
  const switchIndex = Math.max(
    0,
    devices.filter((d) => d.kind === "switch").findIndex((d) => d.id === selectedDeviceId)
  );

  const currentPriority = normalizeBridgePriority(selected?.stpPriority);
  const currentMac = effectiveMac(devices, selected?.id);

  const [macDraft, setMacDraft] = useState(currentMac);
  const [macError, setMacError] = useState<string | null>(null);

  useEffect(() => {
    setMacDraft(currentMac);
    setMacError(null);
  }, [selected?.id, currentMac]);

  const connectedLinks = selected
    ? links.filter((l) => l.source === selected.id || l.target === selected.id)
    : [];

  const rootSwitch = stpSimulation ? stpSimulation.switches[stpSimulation.rootSwitchId] : null;

  // Datos reales para la pestaña Verificación (show spanning-tree).
  const stpView = useMemo(
    () =>
      selected && stpSimulation && selected.kind === "switch"
        ? buildStpView(stpSimulation, selected, devices, links) ?? undefined
        : undefined,
    [selected, stpSimulation, devices, links]
  );
  // Tabla de rutas para `show ip route` (solo routers). Con Dijkstra o Bellman-Ford se calcula
  // desde ESTE router; en capa 2 (Prim/Kruskal) no corre ningún protocolo y solo salen las conectadas.
  const network = useNetworkStore((s) => s.network);
  const result = useNetworkStore((s) => s.result);
  const selectedAlgorithmId = useNetworkStore((s) => s.selectedAlgorithmId);
  const routes = useMemo(() => {
    if (!selected || selected.kind !== "router") return undefined;
    const algorithm =
      selectedAlgorithmId === "dijkstra" || selectedAlgorithmId === "bellmanFord"
        ? selectedAlgorithmId
        : null;
    if (algorithm === null) return buildRouteEntries(selected.id, devices, links, undefined);

    let routing =
      result?.algorithmId === algorithm && result.routing?.sourceId === selected.id
        ? result.routing
        : undefined;
    if (!routing) {
      try {
        routing = runAlgorithm(algorithm, buildEffectiveNetwork(network), {
          startNodeId: selected.id,
        }).routing;
      } catch {
        routing = undefined;
      }
    }
    return buildRouteEntries(selected.id, devices, links, routing, algorithm);
  }, [selected, selectedAlgorithmId, result, network, devices, links]);

  // ¿Algún costo o prioridad salió de un dato de fabricante sin verificar?
  const vendorDataPending = useMemo(
    () => buildStpInputs(devices, links, disabledLinkIds).usedPendingData,
    [devices, links, disabledLinkIds]
  );

  const handleMacChange = (value: string) => {
    setMacDraft(value);
    const trimmed = value.trim();
    if (trimmed === "" || !MAC_REGEX.test(trimmed)) {
      setMacError("Usa formato MAC hex (ej. 00:1A:2B:00:00:01)");
    } else {
      setMacError(null);
    }
  };

  const commitMac = () => {
    if (!selected) return;
    const normalized = normalizeMacAddress(macDraft, switchIndex + 1);
    setMacDraft(normalized);
    setMacError(null);
    updateDevice(selected.id, { macAddress: normalized });
  };

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="Perfil del dispositivo"
        className="rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-xl"
      >
        <h2 className="mb-3 text-sm font-semibold text-slate-100">Perfil del dispositivo</h2>
        {selected ? (
          <>
            <DevicePanel
              device={selected}
              devices={devices}
              links={links}
              stp={stpView}
              routes={routes}
              onChange={(id, patch) => updateDevice(id, patch)}
            />

            {selected.kind === "switch" && (
              <div className="mt-4 space-y-3 border-t border-slate-700 pt-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
                    Identidad Bridge STP
                  </h3>
                  <span className="font-mono text-[11px] text-slate-400">
                    {currentPriority}.{currentMac}
                  </span>
                </div>

                <div>
                  <label
                    htmlFor="stp-priority-select"
                    className="mb-1 block text-xs text-slate-300"
                  >
                    Prioridad de Bridge (múltiplos de 4096)
                  </label>
                  <select
                    id="stp-priority-select"
                    value={currentPriority}
                    onChange={(e) =>
                      updateDevice(selected.id, { stpPriority: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
                  >
                    {PRIORITY_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {p} {p === 32768 ? "(Por defecto)" : p === 0 ? "(Máxima prioridad)" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="stp-mac-input" className="mb-1 block text-xs text-slate-300">
                    Dirección MAC (editable · desempate Root Bridge)
                  </label>
                  <input
                    id="stp-mac-input"
                    type="text"
                    value={macDraft}
                    placeholder="00:1A:2B:00:00:01"
                    onChange={(e) => handleMacChange(e.target.value)}
                    onBlur={commitMac}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.currentTarget.blur();
                      }
                    }}
                    aria-invalid={macError ? true : undefined}
                    className={`w-full rounded-lg border bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-white focus:outline-none ${
                      macError ? "border-amber-400" : "border-slate-600 focus:border-cyan-400"
                    }`}
                  />
                  {macError && <p className="mt-1 text-[11px] text-amber-300">{macError}</p>}
                </div>

                {connectedLinks.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <span className="block text-xs font-medium text-slate-300">
                      Puertos y velocidad de enlace
                    </span>
                    {connectedLinks.map((link) => {
                      const peerId = link.source === selected.id ? link.target : link.source;
                      const peerLabel = devices.find((d) => d.id === peerId)?.label ?? peerId;
                      const isDisabled = disabledLinkIds.includes(link.id);

                      return (
                        <div
                          key={link.id}
                          className="flex flex-col gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 p-2 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-200">↔ {peerLabel}</span>
                            <button
                              type="button"
                              onClick={() => toggleLinkEnabled(link.id)}
                              className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                isDisabled
                                  ? "bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/50"
                                  : "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/50"
                              }`}
                            >
                              {isDisabled ? "Enlace caído" : "Enlace activo"}
                            </button>
                          </div>
                          <select
                            aria-label={`Velocidad enlace hacia ${peerLabel}`}
                            value={link.speedMbps ?? BANDWIDTH_OPTIONS.find((b) => b.cost === link.cost)?.mbps ?? ""}
                            onChange={(e) => {
                              const mbps = Number(e.target.value);
                              if (mbps > 0) setLinkBandwidth(link.id, mbps);
                            }}
                            className="rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:border-cyan-400 focus:outline-none"
                          >
                            <option value="" disabled>
                              Costo personalizado ({link.cost})
                            </option>
                            {BANDWIDTH_OPTIONS.map((opt) => (
                              <option key={opt.mbps} value={opt.mbps}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-400">
            Haz clic en un switch o router del lienzo para editar su perfil, prioridad STP y MAC.
          </p>
        )}
      </section>

      <section
        aria-label="Simulación Protocolo STP"
        className="rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-cyan-400">Protocolo STP (802.1D)</h2>
          {stpSimulation && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                stpSimulation.converged
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-amber-500/20 text-amber-300"
              }`}
            >
              {stpSimulation.converged ? "Convergido" : "Convergiendo…"}
            </span>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={runStpSimulation}
            className="flex-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
          >
            {stpSimulation ? "Recalcular STP" : "Simular STP"}
          </button>
          {stpSimulation && (
            <button
              type="button"
              onClick={clearStpSimulation}
              className="rounded-lg border border-slate-600 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Limpiar
            </button>
          )}
        </div>

        {stpSimulation && stpSimulation.partitionCount > 1 && (
          <p
            role="status"
            className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200"
          >
            La red está partida en {stpSimulation.partitionCount} grupos aislados. Cada grupo elige su
            propio Root Bridge:{" "}
            {stpSimulation.rootSwitchIds
              .map((id) => stpSimulation.switches[id]?.label ?? id)
              .join(", ")}
            .
          </p>
        )}

        {stpSimulation && vendorDataPending && (
          <p
            role="status"
            className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
          >
            Algunos costos o prioridades usan datos de fabricante sin verificar (revisa los avisos
            del perfil). El resultado es una aproximación.
          </p>
        )}

        {stpFailoverEstimates.length > 0 && (
          <div className="mt-3 space-y-2 rounded-lg border border-amber-500/40 bg-amber-950/25 p-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
              Reconvergencia por caída de enlace (STP vs. RSTP)
            </div>
            {stpFailoverEstimates.map((est) => (
              <div
                key={est.linkId}
                className="space-y-1 rounded border border-slate-700/80 bg-slate-900/90 p-2 text-[11px]"
              >
                <div className="flex items-center justify-between font-semibold text-slate-100">
                  <span>
                    {est.sourceLabel} ↔ {est.targetLabel}
                  </span>
                  {est.touchesRootBridge && (
                    <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                      Toca Root Bridge
                    </span>
                  )}
                </div>
                <div className="font-mono text-[10px] text-slate-400">{est.previousRoles}</div>
                <div className="grid grid-cols-2 gap-1.5 pt-0.5 font-mono">
                  <div className="rounded bg-amber-950/70 px-2 py-1 text-amber-200">
                    STP (802.1D): <strong>{est.stpConvergenceSec}s</strong>
                  </div>
                  <div className="rounded bg-emerald-950/70 px-2 py-1 text-emerald-200">
                    RSTP (802.1w): <strong>{est.rstpConvergenceSec}s</strong>
                  </div>
                </div>
                <p className="text-[10px] leading-snug text-slate-400">{est.reason}</p>
              </div>
            ))}
          </div>
        )}

        {stpSimulation && (
          <div className="mt-3 space-y-3 text-xs">
            <div className="rounded-lg border border-slate-700 bg-slate-800/80 p-2.5">
              <div className="text-slate-400">Root Bridge elegido:</div>
              <div className="mt-0.5 font-mono font-bold text-emerald-300">
                {rootSwitch?.label} ({stpSimulation.rootBridgeId})
              </div>
              <div className="mt-1.5 flex justify-between text-[11px] text-slate-300">
                <span>Activos: {stpSimulation.activeEdgeIds.length}</span>
                <span>Bloqueados: {stpSimulation.blockedEdgeIds.length}</span>
                <span>Costo: {stpSimulation.totalActiveCost}</span>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-800/50 p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">Reloj de simulación</span>
                <span className="font-mono text-sm font-bold text-cyan-300">
                  {stpSimulation.clockSec.toFixed(1)}s
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {stpClockPlaying ? (
                  <button
                    type="button"
                    onClick={pauseStpClock}
                    className="rounded bg-amber-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-400"
                  >
                    Pausar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={playStpClock}
                    disabled={stpSimulation.converged}
                    className="rounded bg-emerald-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                  >
                    Iniciar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => stepStpClock(5)}
                  disabled={stpSimulation.converged}
                  className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  +5s
                </button>
                <button
                  type="button"
                  onClick={resetStpClock}
                  className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                >
                  0s
                </button>
                <select
                  aria-label="Velocidad del reloj STP"
                  value={stpClockSpeed}
                  onChange={(e) => setStpClockSpeed(Number(e.target.value))}
                  className="ml-auto rounded border border-slate-600 bg-slate-900 px-1.5 py-1 text-slate-200"
                >
                  <option value={1}>1x</option>
                  <option value={2}>2x</option>
                  <option value={5}>5x</option>
                  <option value={10}>10x</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <label className="flex flex-col text-[10px] text-slate-400">
                  Hello (s)
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={stpTimers.helloTime}
                    onChange={(e) => setStpTimers({ helloTime: Math.max(1, Number(e.target.value)) })}
                    className="mt-0.5 rounded border border-slate-600 bg-slate-900 px-1.5 py-1 text-xs text-white"
                  />
                </label>
                <label className="flex flex-col text-[10px] text-slate-400">
                  Fwd Delay (s)
                  <input
                    type="number"
                    min={4}
                    max={30}
                    value={stpTimers.forwardDelay}
                    onChange={(e) =>
                      setStpTimers({ forwardDelay: Math.max(1, Number(e.target.value)) })
                    }
                    className="mt-0.5 rounded border border-slate-600 bg-slate-900 px-1.5 py-1 text-xs text-white"
                  />
                </label>
                <label className="flex flex-col text-[10px] text-slate-400">
                  Max Age (s)
                  <input
                    type="number"
                    min={6}
                    max={40}
                    value={stpTimers.maxAge}
                    onChange={(e) => setStpTimers({ maxAge: Math.max(1, Number(e.target.value)) })}
                    className="mt-0.5 rounded border border-slate-600 bg-slate-900 px-1.5 py-1 text-xs text-white"
                  />
                </label>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}