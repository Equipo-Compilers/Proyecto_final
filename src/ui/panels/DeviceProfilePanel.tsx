import { useNetworkStore } from "../../store/networkStore";
import { DevicePanel } from "../vendor/DevicePanel";

export function DeviceProfilePanel() {
  const devices = useNetworkStore((s) => s.network.devices);
  const links = useNetworkStore((s) => s.network.links);
  const selectedDeviceId = useNetworkStore((s) => s.selectedDeviceId);
  const updateDevice = useNetworkStore((s) => s.updateDevice);

  const selected = devices.find((d) => d.id === selectedDeviceId);

  return (
    <section
      aria-label="Perfil del dispositivo"
      className="rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-xl"
    >
      <h2 className="mb-3 text-sm font-semibold text-slate-100">Perfil del dispositivo</h2>
      {selected ? (
        <DevicePanel
          device={selected}
          devices={devices}
          links={links}
          onChange={(id, patch) => updateDevice(id, patch)}
        />
      ) : (
        <p className="text-sm text-slate-400">
          Haz clic en un switch o router del lienzo para elegir su marca y ver su configuración.
        </p>
      )}
    </section>
  );
}
