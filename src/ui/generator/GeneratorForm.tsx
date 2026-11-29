import { useMemo, useState, type ChangeEvent } from "react";

import {
  DEFAULT_TOPOLOGY_OPTIONS,
  PATTERN_HINTS,
  PATTERN_LABELS,
  REDUNDANCY_LABELS,
  TOPOLOGY_LIMITS,
  TOPOLOGY_TEMPLATES,
  TopologyError,
  generateTopology,
  getTopologyWarnings,
  validateTopologyOptions,
  type CostMode,
  type RedundancyLevel,
  type TopologyField,
  type TopologyOptions,
  type TopologyPattern,
  type TopologyTemplate,
} from "../../core/generator/topologyGenerator";
import type { Network, Position } from "../../core/model/network";
import { useNetworkStore } from "../../store/networkStore";

interface FormState {
  routers: string;
  switches: string;
  pcs: string;
  servers: string;
  accessPoints: string;
  portsPerSwitch: string;
  seed: string;
  pattern: TopologyPattern;
  redundancy: RedundancyLevel;
  costMode: CostMode;
}

type NumericField =
  | "routers"
  | "switches"
  | "pcs"
  | "servers"
  | "accessPoints"
  | "portsPerSwitch"
  | "seed";

const INITIAL: FormState = {
  routers: String(DEFAULT_TOPOLOGY_OPTIONS.routers),
  switches: String(DEFAULT_TOPOLOGY_OPTIONS.switches),
  pcs: String(DEFAULT_TOPOLOGY_OPTIONS.pcs),
  servers: String(DEFAULT_TOPOLOGY_OPTIONS.servers),
  accessPoints: String(DEFAULT_TOPOLOGY_OPTIONS.accessPoints),
  portsPerSwitch: String(DEFAULT_TOPOLOGY_OPTIONS.portsPerSwitch),
  seed: String(DEFAULT_TOPOLOGY_OPTIONS.seed),
  pattern: DEFAULT_TOPOLOGY_OPTIONS.pattern,
  redundancy: DEFAULT_TOPOLOGY_OPTIONS.redundancy,
  costMode: DEFAULT_TOPOLOGY_OPTIONS.costMode,
};

function toForm(o: TopologyOptions): FormState {
  return {
    routers: String(o.routers),
    switches: String(o.switches),
    pcs: String(o.pcs),
    servers: String(o.servers),
    accessPoints: String(o.accessPoints),
    portsPerSwitch: String(o.portsPerSwitch),
    seed: String(o.seed),
    pattern: o.pattern,
    redundancy: o.redundancy,
    costMode: o.costMode,
  };
}

interface PendingGeneration {
  options: TopologyOptions;
  name?: string;
}

const COUNT_INPUTS: { key: NumericField; label: string }[] = [
  { key: "routers", label: "Routers" },
  { key: "switches", label: "Switches" },
  { key: "pcs", label: "PCs" },
  { key: "servers", label: "Servidores" },
  { key: "accessPoints", label: "Puntos de acceso" },
];

function toNumber(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

function toOptions(form: FormState): TopologyOptions {
  return {
    routers: toNumber(form.routers),
    switches: toNumber(form.switches),
    pcs: toNumber(form.pcs),
    servers: toNumber(form.servers),
    accessPoints: toNumber(form.accessPoints),
    portsPerSwitch: toNumber(form.portsPerSwitch),
    seed: toNumber(form.seed),
    pattern: form.pattern,
    redundancy: form.redundancy,
    costMode: form.costMode,
  };
}

/** Acomoda visualmente los nodos según el patrón elegido (estrella, anillo, malla o jerárquico). */
function applyPatternLayout(network: Network, pattern: string): Network {
  const core = network.devices.filter((d) => d.kind === "router" || d.kind === "switch");
  const endpoints = network.devices.filter((d) => d.kind !== "router" && d.kind !== "switch");

  if (core.length === 0) return network;

  const isStar = pattern === "star";
  const isRadial = pattern === "ring" || pattern === "partialMesh" || pattern === "mesh";

  if (!isStar && !isRadial) {
    return network;
  }

  const cx = 480;
  const cy = 320;
  const positions = new Map<string, Position>();
  const coreIds = new Set(core.map((c) => c.id));

  if (isStar) {
    const degree = new Map<string, number>();
    core.forEach((c) => degree.set(c.id, 0));
    for (const link of network.links) {
      if (coreIds.has(link.source)) degree.set(link.source, (degree.get(link.source) ?? 0) + 1);
      if (coreIds.has(link.target)) degree.set(link.target, (degree.get(link.target) ?? 0) + 1);
    }

    const sorted = [...core].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
    const hub = sorted[0];
    const satellites = sorted.slice(1);

    positions.set(hub.id, { x: cx, y: cy });

    if (satellites.length > 0) {
      const radius = Math.max(175, satellites.length * 34);
      satellites.forEach((sat, idx) => {
        const angle = (2 * Math.PI * idx) / satellites.length - Math.PI / 2;
        positions.set(sat.id, {
          x: Math.round(cx + radius * Math.cos(angle)),
          y: Math.round(cy + radius * Math.sin(angle)),
        });
      });
    }
  } else {
    const radius = core.length === 1 ? 0 : Math.max(170, core.length * 36);
    core.forEach((node, idx) => {
      const angle = (2 * Math.PI * idx) / core.length - Math.PI / 2;
      positions.set(node.id, {
        x: Math.round(cx + radius * Math.cos(angle)),
        y: Math.round(cy + radius * Math.sin(angle)),
      });
    });
  }

  const childrenByCore = new Map<string, string[]>();
  const orphans: string[] = [];

  for (const ep of endpoints) {
    const link = network.links.find(
      (l) =>
        (l.source === ep.id && coreIds.has(l.target)) ||
        (l.target === ep.id && coreIds.has(l.source))
    );
    if (!link) {
      orphans.push(ep.id);
      continue;
    }
    const parentId = link.source === ep.id ? link.target : link.source;
    const list = childrenByCore.get(parentId) ?? [];
    list.push(ep.id);
    childrenByCore.set(parentId, list);
  }

  for (const [parentId, childIds] of childrenByCore.entries()) {
    const pPos = positions.get(parentId) ?? { x: cx, y: cy };
    const isCenter = pPos.x === cx && pPos.y === cy;
    const baseAngle = isCenter ? Math.PI / 2 : Math.atan2(pPos.y - cy, pPos.x - cx);
    const spread = Math.min(Math.PI * 0.7, Math.max(0, childIds.length - 1) * 0.3);

    childIds.forEach((childId, idx) => {
      const offset =
        childIds.length === 1 ? 0 : -spread / 2 + (spread * idx) / (childIds.length - 1);
      const angle = baseAngle + offset;
      positions.set(childId, {
        x: Math.round(pPos.x + 135 * Math.cos(angle)),
        y: Math.round(pPos.y + 135 * Math.sin(angle)),
      });
    });
  }

  orphans.forEach((id, idx) => {
    positions.set(id, { x: 140 + idx * 130, y: cy + 320 });
  });

  return {
    ...network,
    devices: network.devices.map((d) => ({
      ...d,
      position: positions.get(d.id) ?? d.position,
    })),
  };
}

const inputClass =
  "w-full rounded-lg border bg-slate-900 px-2 py-1.5 text-white focus:outline-none";

export function GeneratorForm() {
  const setNetwork = useNetworkStore((s) => s.setNetwork);
  const currentDevices = useNetworkStore((s) => s.network.devices.length);

  const [form, setForm] = useState<FormState>(INITIAL);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [pending, setPending] = useState<PendingGeneration | null>(null);

  const options = useMemo(() => toOptions(form), [form]);
  const errors = useMemo(() => validateTopologyOptions(options), [options]);
  const warnings = useMemo(() => getTopologyWarnings(options), [options]);
  const hasErrors = Object.keys(errors).length > 0;

  const networkDevices = options.routers + options.switches;
  const endpoints = options.pcs + options.servers + options.accessPoints;
  const total = networkDevices + endpoints;

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setMessage(null);
    setPending(null);
  };

  const onNumber = (key: NumericField) => (e: ChangeEvent<HTMLInputElement>) =>
    update(key, e.target.value);

  const onRandomSeed = () => update("seed", String(Math.floor(Math.random() * 1_000_000)));

  const onReset = () => {
    setForm(INITIAL);
    setMessage(null);
    setPending(null);
  };

  const requestGeneration = (request: PendingGeneration) => {
    if (currentDevices > 0) {
      setMessage(null);
      setPending(request);
    } else {
      runGeneration(request);
    }
  };

  const runGeneration = ({ options: chosen, name }: PendingGeneration) => {
    setPending(null);
    try {
      const generated = generateTopology(chosen);
      const shapedNetwork = applyPatternLayout(generated.network, chosen.pattern);
      const stats = generated.stats;

      setNetwork(name === undefined ? shapedNetwork : { ...shapedNetwork, name });
      setMessage({
        kind: "ok",
        text:
          `Red generada (${PATTERN_LABELS[chosen.pattern]}): ${stats.devices} dispositivos y ${stats.links} enlaces ` +
          `(${stats.cycles} ${stats.cycles === 1 ? "ciclo" : "ciclos"}, ${stats.freePorts} puertos libres en switches).`,
      });
    } catch (error) {
      setMessage({
        kind: "error",
        text:
          error instanceof TopologyError || error instanceof Error
            ? error.message
            : "No se pudo generar la red.",
      });
    }
  };

  const onGenerate = () => {
    if (!hasErrors) requestGeneration({ options });
  };

  const onTemplate = (template: TopologyTemplate) => {
    setForm(toForm(template.options));
    requestGeneration({ options: template.options, name: `Plantilla: ${template.label}` });
  };

  const borderFor = (field: TopologyField) =>
    errors[field] ? "border-rose-500" : "border-slate-600 focus:border-cyan-400";

  const fieldError = (field: TopologyField) =>
    errors[field] ? (
      <p role="alert" className="mt-1 text-xs text-rose-300">
        {errors[field]}
      </p>
    ) : null;

  const buttonClass =
    "rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 transition hover:bg-slate-700 active:scale-95";

  return (
    <section className="rounded-xl border border-slate-700 bg-slate-800 p-4 shadow-lg">
      <h2 className="mb-1 text-lg font-semibold text-cyan-400">Generar red</h2>
      <p className="mb-3 text-xs text-slate-500">
        Elige cuántos equipos quieres y cómo se conectan. La misma semilla da siempre la misma red.
      </p>

      <div className="mb-4">
        <p className="mb-2 text-sm text-slate-300">Plantillas</p>
        <div className="grid grid-cols-3 gap-2">
          {TOPOLOGY_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => onTemplate(template)}
              title={template.description}
              className="rounded-lg border border-slate-600 px-2 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400 hover:bg-slate-700 active:scale-95"
            >
              {template.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {COUNT_INPUTS.map(({ key, label }) => (
          <div key={key}>
            <label className="mb-1 block text-sm text-slate-300" htmlFor={`gen-${key}`}>
              {label}
            </label>
            <input
              id={`gen-${key}`}
              type="number"
              min={0}
              max={TOPOLOGY_LIMITS.maxDevices}
              value={form[key]}
              onChange={onNumber(key)}
              aria-invalid={errors[key] ? true : undefined}
              className={`${inputClass} ${borderFor(key)}`}
            />
          </div>
        ))}
        <div>
          <label className="mb-1 block text-sm text-slate-300" htmlFor="gen-ports">
            Puertos por switch
          </label>
          <input
            id="gen-ports"
            type="number"
            min={TOPOLOGY_LIMITS.minPorts}
            max={TOPOLOGY_LIMITS.maxPorts}
            value={form.portsPerSwitch}
            onChange={onNumber("portsPerSwitch")}
            aria-invalid={errors.portsPerSwitch ? true : undefined}
            className={`${inputClass} ${borderFor("portsPerSwitch")}`}
          />
        </div>
      </div>
      {COUNT_INPUTS.map(({ key }) => (
        <div key={key}>{fieldError(key)}</div>
      ))}
      {fieldError("portsPerSwitch")}

      <p className={`mt-3 text-sm ${errors.total ? "text-rose-300" : "text-slate-400"}`}>
        {Number.isFinite(total)
          ? `Total: ${total} dispositivos (${networkDevices} de red + ${endpoints} equipos finales)`
          : "Total: revisa los números"}
        {errors.total && <span role="alert"> · {errors.total}</span>}
      </p>

      <div className="mt-3">
        <label className="mb-1 block text-sm text-slate-300" htmlFor="gen-pattern">
          Patrón
        </label>
        <select
          id="gen-pattern"
          value={form.pattern}
          onChange={(e: ChangeEvent<HTMLSelectElement>) =>
            update("pattern", e.target.value as TopologyPattern)
          }
          className={`${inputClass} ${borderFor("pattern")}`}
        >
          {(Object.keys(PATTERN_LABELS) as TopologyPattern[]).map((p) => (
            <option key={p} value={p}>
              {PATTERN_LABELS[p]}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">{PATTERN_HINTS[form.pattern]}</p>
        {fieldError("pattern")}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label className="mb-1 block text-sm text-slate-300" htmlFor="gen-redundancy">
            Redundancia
          </label>
          <select
            id="gen-redundancy"
            value={form.redundancy}
            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
              update("redundancy", Number(e.target.value) as RedundancyLevel)
            }
            className={`${inputClass} ${borderFor("redundancy")}`}
          >
            {([0, 1, 2, 3] as RedundancyLevel[]).map((level) => (
              <option key={level} value={level}>
                {REDUNDANCY_LABELS[level]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm text-slate-300" htmlFor="gen-cost">
            Costos
          </label>
          <select
            id="gen-cost"
            value={form.costMode}
            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
              update("costMode", e.target.value as CostMode)
            }
            className={`${inputClass} border-slate-600 focus:border-cyan-400`}
          >
            <option value="speed">Según la velocidad</option>
            <option value="random">Aleatorios (1 a 10)</option>
          </select>
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Más redundancia agrega más enlaces extra. Con costos por velocidad: 10 Gbps = 1, 1 Gbps = 10, 100 Mbps = 100.
      </p>

      <div className="mt-3">
        <label className="mb-1 block text-sm text-slate-300" htmlFor="gen-seed">
          Semilla
        </label>
        <div className="flex gap-2">
          <input
            id="gen-seed"
            type="number"
            min={0}
            value={form.seed}
            onChange={onNumber("seed")}
            aria-invalid={errors.seed ? true : undefined}
            className={`${inputClass} ${borderFor("seed")}`}
          />
          <button type="button" onClick={onRandomSeed} className={`${buttonClass} shrink-0`}>
            Otra
          </button>
        </div>
        {fieldError("seed")}
      </div>

      {warnings.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
          {warnings.map((warning) => (
            <li key={warning}>⚠ {warning}</li>
          ))}
        </ul>
      )}

      {pending && (
        <div
          role="alertdialog"
          className="mt-3 rounded-lg border border-amber-500/60 bg-amber-950/50 px-3 py-3 text-sm text-amber-100"
        >
          <p>
            Se reemplazará la red actual ({currentDevices}{" "}
            {currentDevices === 1 ? "dispositivo" : "dispositivos"}). Lo que no hayas exportado se
            perderá.
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => runGeneration(pending)}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-medium text-slate-900 transition hover:bg-amber-400 active:scale-95"
            >
              Reemplazar
            </button>
            <button type="button" onClick={() => setPending(null)} className={buttonClass}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onGenerate}
          disabled={hasErrors}
          className="flex-1 rounded-lg bg-cyan-500 px-4 py-2 font-medium text-slate-900 transition hover:bg-cyan-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Generar red
        </button>
        <button type="button" onClick={onReset} className={buttonClass}>
          Restablecer
        </button>
      </div>

      {message && (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={`mt-3 rounded-lg px-3 py-2 text-sm ${
            message.kind === "error"
              ? "bg-rose-950 text-rose-300"
              : "bg-emerald-950 text-emerald-300"
          }`}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}