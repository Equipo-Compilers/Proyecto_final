// src/ui/vendor/DevicePanel.tsx
// ÚNICO punto de conexión de la fase 6 con el resto de la app.
// Panel del dispositivo con 3 pestañas (CONTEXTO §10):
//   Parámetros · Configuración generada · Verificación
// Recibe todo por props: no importa el store.
import { useState } from 'react';
import {
  bridgePriority,
  buildCiscoInput,
  generateCiscoConfig,
  resolveProfile,
  tplinkGuide,
  type DeviceLike,
  type LinkLike,
  type RouteEntry,
  type StpView,
  type VendorId,
} from '../../core/vendors';
import { ConfigPanel } from './ConfigPanel';
import { MiniTerminal } from './MiniTerminal';
import { VendorSelector } from './VendorSelector';

type PanelDevice = DeviceLike & { label?: string };
type Tab = 'params' | 'config' | 'verify';

const TABS: { id: Tab; label: string }[] = [
  { id: 'params', label: 'Parámetros' },
  { id: 'config', label: 'Configuración generada' },
  { id: 'verify', label: 'Verificación' },
];

interface Props<D extends PanelDevice, L extends LinkLike> {
  device: D;
  devices: D[];
  links: L[];
  /** Conectar con la acción del store, p. ej. (id, patch) => updateDevice(id, patch). */
  onChange: (id: string, patch: { vendor: VendorId; model: string; stpPriority: number | undefined }) => void;
  /** Resultado de la Fase 4 (opcional hasta que exista). */
  stp?: StpView;
  /** Resultado de la Fase 2 (opcional hasta que exista). */
  routes?: RouteEntry[];
}

export function DevicePanel<D extends PanelDevice, L extends LinkLike>({
  device, devices, links, onChange, stp, routes,
}: Props<D, L>) {
  const [tab, setTab] = useState<Tab>('params');

  // Solo switches y routers tienen marca/modelo; PCs, servidores y AP no.
  if (device.kind !== 'switch' && device.kind !== 'router') {
    return <p className="text-sm text-slate-400">Este tipo de dispositivo no usa perfil de fabricante.</p>;
  }
  const profile = resolveProfile(device);

  const input = buildCiscoInput(device, devices, links);
  const ciscoText = input ? generateCiscoConfig(input) : null;
  const guide =
    profile.vendor === 'tplink'
      ? tplinkGuide(profile, device.kind === 'switch' ? 'stp' : 'staticRoute', {
          priority: bridgePriority(device).value,
        })
      : undefined;

  return (
    <div className="space-y-3">
      <div role="tablist" className="flex gap-1 border-b border-slate-700">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`px-3 py-2 text-sm ${tab === t.id ? 'border-b-2 border-cyan-400 font-medium text-slate-100' : 'text-slate-400'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'params' && <VendorSelector device={device} onChange={(patch) => onChange(device.id, patch)} />}
      {tab === 'config' && <ConfigPanel ciscoText={ciscoText} guide={guide} />}
      {tab === 'verify' && (
        <MiniTerminal
          hostname={device.label ?? device.id}
          context={{ profile, stp, routes, runningConfig: ciscoText ?? undefined }}
        />
      )}
    </div>
  );
}
