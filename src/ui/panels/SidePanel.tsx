import { useState } from "react";

import { useNetworkStore } from "../../store/networkStore";
import { ComparisonPanel } from "../comparison/ComparisonPanel";
import { RoutingComparisonPanel } from "../comparison/RoutingComparisonPanel";
import { DataToolbar } from "../data/DataToolbar";
import { GeneratorForm } from "../generator/GeneratorForm";
import { AlgorithmSelector } from "../results/AlgorithmSelector";
import { ModeSelector } from "../results/ModeSelector";
import { PacketPanel } from "../results/PacketPanel";
import { ResultsPanel } from "../results/ResultsPanel";
import { RoutePanel } from "../results/RoutePanel";
import { RoutingTablePanel } from "../results/RoutingTablePanel";
import { DeviceProfilePanel } from "./DeviceProfilePanel";

type WorkspaceTab = "simulacion" | "topologia" | "comparacion";

export function SidePanel() {
  const mode = useNetworkStore((s) => s.analysisMode);
  const selectedDeviceId = useNetworkStore((s) => s.selectedDeviceId);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("simulacion");

  const tabButtonClass = (tab: WorkspaceTab) =>
    `flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition sm:text-sm ${
      activeTab === tab
        ? "bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/20"
        : "bg-slate-800/80 text-slate-300 hover:bg-slate-800 hover:text-white"
    }`;

  return (
    <section aria-label="Controles y análisis de red" className="flex w-full flex-col gap-4">
      {/* Barra superior del área de trabajo: selector de capa + pestañas */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-3.5 shadow-lg lg:flex-row lg:items-center lg:justify-between">
        <div className="w-full lg:w-auto lg:min-w-72">
          <ModeSelector />
        </div>

        <nav
          aria-label="Secciones del simulador"
          className="flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            onClick={() => setActiveTab("simulacion")}
            className={tabButtonClass("simulacion")}
          >
            <span>Simulación y Dispositivos</span>
            {selectedDeviceId && (
              <span
                title="Dispositivo seleccionado"
                className={`h-2 w-2 rounded-full ${
                  activeTab === "simulacion" ? "bg-slate-950" : "bg-cyan-400"
                }`}
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("topologia")}
            className={tabButtonClass("topologia")}
          >
            Generador y Datos
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("comparacion")}
            className={tabButtonClass("comparacion")}
          >
            Comparación y Gráficas
          </button>
        </nav>
      </div>

      {/* Pestaña 1: Algoritmos, Resultados, STP y Perfil del Dispositivo en 2 columnas */}
      {activeTab === "simulacion" && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-6">
            <AlgorithmSelector />
            <ResultsPanel />
            {mode === "layer3" && <RoutePanel />}
            {mode === "layer3" && <PacketPanel />}
          </div>

          <div className="flex flex-col gap-4 lg:col-span-6">
            <DeviceProfilePanel />
            {mode === "layer3" && <RoutingTablePanel />}
          </div>
        </div>
      )}

      {/* Pestaña 2: Ejemplos, Importar/Exportar y Generador de topologías lado a lado */}
      {activeTab === "topologia" && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <DataToolbar />
          </div>
          <div className="lg:col-span-7">
            <GeneratorForm />
          </div>
        </div>
      )}

      {/* Pestaña 3: Tabla comparativa y gráfica a ancho completo */}
      {activeTab === "comparacion" && (
        <div className="w-full">
          {mode === "layer2" ? <ComparisonPanel /> : <RoutingComparisonPanel />}
        </div>
      )}
    </section>
  );
}