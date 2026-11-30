// src/ui/vendor/VendorSelector.tsx
// F6-4 · Selector de marca y modelo para el panel de un dispositivo.
// No lee el store: recibe el dispositivo y avisa cambios con `onChange`.
// Conexión sugerida:
//   <VendorSelector device={d} onChange={(patch) => updateDevice(d.id, patch)} />
import {
  GENERIC_PROFILE_ID,
  VENDOR_LABELS,
  getProfileById,
  listProfiles,
  listVendors,
  pendingFields,
  resolveProfile,
  type ProfileKind,
  type Sourced,
  type VendorId,
} from '../../core/vendors';

export interface VendorSelectorDevice {
  id: string;
  kind: string;
  vendor?: string;
  model?: string;
}

interface Props {
  device: VendorSelectorDevice;
  /** Parche para `Device`. Al cambiar de marca se limpia `stpPriority` para heredar el del perfil. */
  onChange: (patch: { vendor: VendorId; model: string; stpPriority: number | undefined }) => void;
}

const STATUS_STYLE: Record<Sourced<unknown>['status'], string> = {
  verified: 'bg-emerald-500/20 text-emerald-300',
  reference: 'bg-sky-500/20 text-sky-300',
  pending: 'bg-amber-500/20 text-amber-300',
};
const STATUS_LABEL: Record<Sourced<unknown>['status'], string> = {
  verified: 'verificado',
  reference: 'referencia',
  pending: 'pendiente',
};

function Row<T>({ label, field, render }: { label: string; field: Sourced<T>; render: (v: T) => string }) {
  const isUrl = field.source.startsWith('http');
  return (
    <div className="py-2 border-b border-slate-700 last:border-0">
      <div className="flex items-baseline justify-between gap-2">
        <dt className="text-sm text-slate-400">{label}</dt>
        <dd className="text-sm font-medium text-slate-100 text-right">{render(field.value)}</dd>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <span className={`rounded px-1.5 py-0.5 ${STATUS_STYLE[field.status]}`}>{STATUS_LABEL[field.status]}</span>
        {isUrl ? (
          <a href={field.source} target="_blank" rel="noreferrer" className="underline break-all focus:outline focus:outline-2">
            fuente
          </a>
        ) : (
          <span>{field.source}</span>
        )}
      </div>
      {field.note && <p className="mt-1 text-xs text-slate-400">{field.note}</p>}
    </div>
  );
}

export function VendorSelector({ device, onChange }: Props) {
  const profile = resolveProfile(device);
  const vendor: VendorId = (getProfileById(device.model)?.vendor ?? 'generic') as VendorId;
  // Solo switches y routers tienen perfil; PCs, servidores y AP no.
  const kind: ProfileKind | null = device.kind === 'switch' ? 'switch' : device.kind === 'router' ? 'router' : null;

  if (!kind) {
    return <p className="text-sm text-slate-400">Este tipo de dispositivo no usa perfil de fabricante.</p>;
  }

  const models = vendor === 'generic' ? [] : listProfiles(vendor, kind);
  const pending = pendingFields(profile);

  // Al cambiar de marca/modelo se manda la prioridad por defecto del NUEVO perfil como número
  // (no `undefined`), para que el store recalcule el STP en el acto. En routers no aplica.
  const defaultPriority = (id: string): number | undefined =>
    kind === 'switch' ? getProfileById(id)?.stp.defaultPriority.value : undefined;

  const pickVendor = (v: VendorId) => {
    const first = v === 'generic' ? undefined : listProfiles(v, kind)[0];
    const id = first?.id ?? GENERIC_PROFILE_ID;
    onChange({ vendor: v, model: id, stpPriority: defaultPriority(id) });
  };

  return (
    <section aria-label="Marca y modelo" className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm text-slate-300">
          Marca
          <select
            className="mt-1 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-slate-100"
            value={vendor}
            onChange={(e) => pickVendor(e.target.value as VendorId)}
          >
            {listVendors().map((v) => (
              <option key={v} value={v}>{VENDOR_LABELS[v]}</option>
            ))}
          </select>
        </label>
        <label className="text-sm text-slate-300">
          Modelo
          <select
            className="mt-1 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-slate-100 disabled:bg-slate-900 disabled:text-slate-400"
            value={device.model ?? GENERIC_PROFILE_ID}
            disabled={vendor === 'generic'}
            onChange={(e) => onChange({ vendor, model: e.target.value, stpPriority: defaultPriority(e.target.value) })}
          >
            {vendor === 'generic' && <option value={GENERIC_PROFILE_ID}>{profile.model}</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>{m.model}</option>
            ))}
          </select>
        </label>
      </div>

      {pending.length > 0 && (
        <p role="status" className="rounded bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Datos sin verificar en este perfil: {pending.join(', ')}. La simulación usa valores de respaldo.
        </p>
      )}

      <dl>
        {kind === 'switch' && (
          <>
            <Row label="Protocolos STP" field={profile.stp.protocols} render={(v) => (v.length ? v.join(', ').toUpperCase() : 'ninguno')} />
            <Row label="Prioridad de bridge" field={profile.stp.defaultPriority} render={String} />
            <Row label="Costo de puerto" field={profile.stp.costMethod} render={(v) => (v === 'short' ? 'método corto' : 'método largo')} />
          </>
        )}
        <Row label="Protocolos de ruteo" field={profile.routing.protocols} render={(v) => (v.length ? v.join(', ').toUpperCase() : 'ninguno')} />
        {kind === 'router' && (
          <Row label="Referencia OSPF" field={profile.routing.ospfReferenceMbps} render={(v) => `${v} Mbps`} />
        )}
        <Row
          label="Puertos"
          field={profile.ports}
          render={(g) => g.map((p) => `${p.count} × ${p.speedMbps >= 1000 ? `${p.speedMbps / 1000}G` : `${p.speedMbps}M`} ${p.medium.toUpperCase()}`).join(' + ')}
        />
      </dl>
    </section>
  );
}
