
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";

import type { LinkVisualState } from "../../core/model/linkVisualState";

export interface StpEdgePortBadge {
  role: "ROOT" | "DESIGNATED" | "BLOCKED" | "NONE";
  state: "BLOCKING" | "LISTENING" | "LEARNING" | "FORWARDING" | "DISABLED";
  cost: number;
}

export interface CostEdgeData extends Record<string, unknown> {
  cost: number;
  visualState?: LinkVisualState;
  isRoute?: boolean;
  isTraveled?: boolean;
  isPrimCandidate?: boolean;
  stpSourcePort?: StpEdgePortBadge;
  stpTargetPort?: StpEdgePortBadge;
  onUpdateCost?: (linkId: string, cost: number) => void;
  onDelete?: (linkId: string) => void;
}

export type CostFlowEdge = Edge<CostEdgeData, "costEdge">;

const STATE_COLOR: Record<LinkVisualState, string> = {
  neutral: "#64748b",
  selected: "#10b981",
  discarded: "#f43f5e",
};

const ROLE_SHORT: Record<StpEdgePortBadge["role"], string> = {
  ROOT: "RP",
  DESIGNATED: "DP",
  BLOCKED: "BLK",
  NONE: "—",
};

const STATE_SHORT: Record<StpEdgePortBadge["state"], string> = {
  BLOCKING: "BLK",
  LISTENING: "LSN",
  LEARNING: "LRN",
  FORWARDING: "FWD",
  DISABLED: "DOWN",
};

function stpBadgeTone(port: StpEdgePortBadge): string {
  if (port.role === "BLOCKED" || port.state === "BLOCKING") {
    return "border-rose-500/70 bg-rose-950/95 text-rose-200";
  }
  if (port.state === "FORWARDING") {
    return "border-emerald-500/70 bg-emerald-950/95 text-emerald-200";
  }
  if (port.state === "LISTENING" || port.state === "LEARNING") {
    return "border-amber-400/80 bg-amber-950/95 text-amber-200";
  }
  return "border-slate-600 bg-slate-900/95 text-slate-300";
}

function BpduTraveler({ path }: { path: string }) {
  const pathRef = useRef<SVGPathElement | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let rafId = 0;
    const durationMs = 1400;
    const start = performance.now();

    const step = (now: number) => {
      const el = pathRef.current;
      if (el) {
        const totalLen = el.getTotalLength();
        if (totalLen > 0) {
          const t = ((now - start) % durationMs) / durationMs;
          const pt = el.getPointAtLength(t * totalLen);
          setPoint({ x: pt.x, y: pt.y });
        }
      }
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [path]);

  return (
    <g>
      <path ref={pathRef} d={path} fill="none" stroke="none" />
      {point && (
        <circle
          cx={point.x}
          cy={point.y}
          r={5}
          fill="#fbbf24"
          stroke="#fef08a"
          strokeWidth={1.5}
        />
      )}
    </g>
  );
}

export function CostEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<CostFlowEdge>) {
  const cost = data?.cost ?? 1;
  const visualState = data?.visualState ?? "neutral";
  const isRoute = Boolean(data?.isRoute);
  const isTraveled = Boolean(data?.isTraveled);
  const isPrimCandidate = Boolean(data?.isPrimCandidate);
  const stpSource = data?.stpSourcePort;
  const stpTarget = data?.stpTargetPort;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(cost));

  useEffect(() => {
    setDraft(String(cost));
  }, [cost]);

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });

  const hasStp = Boolean(stpSource || stpTarget);
  const isStpBlocked =
    stpSource?.role === "BLOCKED" ||
    stpTarget?.role === "BLOCKED" ||
    stpSource?.state === "BLOCKING" ||
    stpTarget?.state === "BLOCKING";

  const isStpForwarding =
    hasStp &&
    !isStpBlocked &&
    (stpSource?.state === "FORWARDING" ||
      stpTarget?.state === "FORWARDING");

  const isStpTransitioning =
    hasStp && !isStpBlocked && !isStpForwarding;

  // Los estados definitivos tienen prioridad sobre los candidatos.
  const showPrimCandidate =
    isPrimCandidate &&
    visualState === "neutral" &&
    !isRoute &&
    !isTraveled &&
    !isStpBlocked;

  const strokeColor = isTraveled
    ? "#fb923c"
    : isRoute
      ? "#f59e0b"
      : hasStp
        ? isStpBlocked
          ? "#f43f5e"
          : isStpForwarding
            ? "#10b981"
            : "#fbbf24"
        : showPrimCandidate
          ? "#a78bfa"
          : STATE_COLOR[visualState];

  const commit = () => {
    setEditing(false);
    const parsed = Number(draft);

    if (!Number.isFinite(parsed) || parsed <= 0) {
      setDraft(String(cost));
      return;
    }

    if (parsed !== cost) {
      data?.onUpdateCost?.(id, parsed);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      commit();
    } else if (e.key === "Escape") {
      setDraft(String(cost));
      setEditing(false);
    }
  };

  const onDeleteClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    data?.onDelete?.(id);
  };

  const srcPointX = sourceX + (labelX - sourceX) * 0.24;
  const srcPointY = sourceY + (labelY - sourceY) * 0.24;
  const tgtPointX = targetX + (labelX - targetX) * 0.24;
  const tgtPointY = targetY + (labelY - targetY) * 0.24;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: isTraveled
            ? 5
            : isRoute
              ? 4.5
              : showPrimCandidate
                ? 3.5
                : isStpForwarding || visualState === "selected"
                  ? 3.5
                  : selected
                    ? 3
                    : 2.2,
          strokeDasharray:
            showPrimCandidate
              ? "5 5"
              : !isRoute &&
                  !isTraveled &&
                  (isStpBlocked || visualState === "discarded")
                ? "6 4"
                : isStpTransitioning
                  ? "8 4"
                  : undefined,
        }}
      />

      {isStpTransitioning && <BpduTraveler path={edgePath} />}

      <EdgeLabelRenderer>
        {stpSource && (
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${srcPointX}px, ${srcPointY}px)`,
            }}
            title={`Puerto origen: ${stpSource.role} (${stpSource.state}) · Costo ${stpSource.cost}`}
            className={`nodrag nopan pointer-events-none absolute z-10 rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold shadow ${stpBadgeTone(stpSource)}`}
          >
            {ROLE_SHORT[stpSource.role]}·{STATE_SHORT[stpSource.state]}
          </div>
        )}

        {stpTarget && (
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${tgtPointX}px, ${tgtPointY}px)`,
            }}
            title={`Puerto destino: ${stpTarget.role} (${stpTarget.state}) · Costo ${stpTarget.cost}`}
            className={`nodrag nopan pointer-events-none absolute z-10 rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold shadow ${stpBadgeTone(stpTarget)}`}
          >
            {ROLE_SHORT[stpTarget.role]}·{STATE_SHORT[stpTarget.state]}
          </div>
        )}

        <div
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
          className="nodrag nopan pointer-events-auto absolute z-20 flex items-center gap-1"
        >
          {editing ? (
            <input
              type="number"
              min={1}
              step="any"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={onKeyDown}
              aria-label="Costo del enlace"
              className="w-14 rounded border border-cyan-400 bg-slate-900 px-1.5 py-0.5 text-center text-xs font-semibold text-white focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              title={
                showPrimCandidate
                  ? "Enlace candidato que Prim está evaluando · Clic para editar costo"
                  : "Clic para editar costo"
              }
              className={`rounded-md border px-2 py-0.5 text-xs font-semibold transition ${
                isTraveled
                  ? "border-orange-400 bg-orange-950 text-orange-200"
                  : isRoute
                    ? "border-amber-400 bg-amber-950 text-amber-200"
                    : showPrimCandidate
                      ? "border-violet-400 bg-violet-950 text-violet-200"
                      : visualState === "selected"
                        ? "border-emerald-500 bg-emerald-950 text-emerald-200"
                        : visualState === "discarded"
                          ? "border-rose-500 bg-rose-950 text-rose-200"
                          : selected
                            ? "border-cyan-400 bg-slate-800 text-cyan-300"
                            : "border-slate-600 bg-slate-900 text-slate-200 hover:border-cyan-400"
              }`}
            >
              {cost}
            </button>
          )}

          {selected && !editing && data?.onDelete && (
            <button
              type="button"
              onClick={onDeleteClick}
              title="Eliminar enlace"
              aria-label="Eliminar enlace"
              className="flex h-5 w-5 items-center justify-center rounded-md border border-rose-500/70 bg-rose-950 text-xs font-bold text-rose-200 transition hover:bg-rose-800"
            >
              ×
            </button>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
