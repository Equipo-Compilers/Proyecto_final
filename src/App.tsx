import "@xyflow/react/dist/style.css";

import { NetworkEditor } from "./ui/editor/NetworkEditor";
import { SidePanel } from "./ui/panels/SidePanel";

function App() {
  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-950 text-white">
      <header className="w-full border-b border-slate-800/90 bg-slate-900/75 px-4 py-3.5 backdrop-blur-md sm:px-6 lg:px-8">
        <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-1 lg:flex-row lg:items-center lg:justify-between">
          <h1 className="text-2xl font-bold tracking-tight text-cyan-400 sm:text-3xl">
            Simulador de redes
          </h1>
          <p className="text-xs text-slate-400 sm:text-sm">
            Prevención de bucles en Capa 2 (STP, Prim y Kruskal) y enrutamiento en Capa 3
          </p>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 p-3 sm:p-5 lg:p-6">
        <NetworkEditor />
        <SidePanel />
      </main>
    </div>
  );
}

export default App;