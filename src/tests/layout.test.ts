import { describe, it, expect } from "vitest";

import { generateRandomNetwork } from "../core/generator/randomNetwork";
import { DEFAULT_TOPOLOGY_OPTIONS, generateTopology, type TopologyPattern } from "../core/generator/topologyGenerator";
import type { Device, Link, Network } from "../core/model/network";
import { LAYOUT_DEFAULTS, layoutNetwork } from "../core/utils/layout";

const dev = (id: string, kind: Device["kind"] = "switch"): Device => ({
  id,
  kind,
  label: id,
  position: { x: -1, y: -1 },
  status: "up",
});
const link = (id: string, source: string, target: string): Link => ({ id, source, target, cost: 1, status: "up" });
const net = (devices: Device[], links: Link[]): Network => ({ name: "t", devices, links });
const pos = (n: Network, id: string) => n.devices.find((d) => d.id === id)!.position;

describe("layoutNetwork (F5-6)", () => {
  it("los routers quedan arriba, y cada capa debajo de la anterior", () => {
    const n = layoutNetwork(
      net(
        [dev("R1", "router"), dev("S1"), dev("S2"), dev("PC1", "pc"), dev("PC2", "pc")],
        [link("e1", "R1", "S1"), link("e2", "R1", "S2"), link("e3", "S1", "PC1"), link("e4", "S2", "PC2")]
      )
    );
    expect(pos(n, "R1").y).toBe(LAYOUT_DEFAULTS.originY);
    expect(pos(n, "S1").y).toBe(LAYOUT_DEFAULTS.originY + LAYOUT_DEFAULTS.rowSpacing);
    expect(pos(n, "S2").y).toBe(pos(n, "S1").y);
    expect(pos(n, "PC1").y).toBe(LAYOUT_DEFAULTS.originY + 2 * LAYOUT_DEFAULTS.rowSpacing);
  });

  it("cada PC queda debajo de su switch (y no cruzado con el otro)", () => {
    const n = layoutNetwork(
      net(
        [dev("R1", "router"), dev("S1"), dev("S2"), dev("PC1", "pc"), dev("PC2", "pc"), dev("PC3", "pc"), dev("PC4", "pc")],
        [
          link("e1", "R1", "S1"), link("e2", "R1", "S2"),
          link("e3", "S2", "PC1"), link("e4", "S1", "PC2"), link("e5", "S2", "PC3"), link("e6", "S1", "PC4"),
        ]
      )
    );
    const x = (id: string) => pos(n, id).x;
    const grupo1 = [x("PC2"), x("PC4")];
    const grupo2 = [x("PC1"), x("PC3")];
    const separados = Math.max(...grupo1) < Math.min(...grupo2) || Math.max(...grupo2) < Math.min(...grupo1);
    expect(separados).toBe(true);
    expect(x("S1") < x("S2")).toBe(Math.max(...grupo1) < Math.min(...grupo2));
  });

  it("una capa se centra respecto a la más ancha", () => {
    const n = layoutNetwork(
      net([dev("R1", "router"), dev("S1"), dev("S2"), dev("S3")], [link("e1", "R1", "S1"), link("e2", "R1", "S2"), link("e3", "R1", "S3")])
    );
    expect(pos(n, "R1").x).toBe(pos(n, "S2").x);
  });

  it("sin routers, la raíz es el equipo con más enlaces", () => {
    const n = layoutNetwork(
      net([dev("A"), dev("B"), dev("C"), dev("D")], [link("e1", "A", "B"), link("e2", "B", "C"), link("e3", "B", "D")])
    );
    expect(pos(n, "B").y).toBe(LAYOUT_DEFAULTS.originY);
    expect(pos(n, "A").y).toBeGreaterThan(pos(n, "B").y);
  });

  it("las partes desconectadas quedan en bloques separados, sin encimarse", () => {
    const n = layoutNetwork(
      net([dev("A"), dev("B"), dev("C"), dev("D")], [link("e1", "A", "B"), link("e2", "C", "D")])
    );
    const xs = (ids: string[]) => ids.map((id) => pos(n, id).x);
    expect(Math.max(...xs(["A", "B"]))).toBeLessThan(Math.min(...xs(["C", "D"])));
  });

  it("dispositivos sin enlaces también reciben posición", () => {
    const n = layoutNetwork(net([dev("A"), dev("B")], []));
    expect(pos(n, "A")).not.toEqual(pos(n, "B"));
    expect(n.devices.every((d) => d.position.x >= 0 && d.position.y >= 0)).toBe(true);
  });

  it("red vacía y un solo dispositivo", () => {
    expect(layoutNetwork(net([], [])).devices).toEqual([]);
    const one = layoutNetwork(net([dev("A")], []));
    expect(pos(one, "A")).toEqual({ x: LAYOUT_DEFAULTS.originX, y: LAYOUT_DEFAULTS.originY });
  });

  it("ignora enlaces a sí mismo, repetidos y a dispositivos que no existen", () => {
    const n = layoutNetwork(
      net([dev("A"), dev("B")], [link("e1", "A", "A"), link("e2", "A", "B"), link("e3", "B", "A"), link("e4", "A", "ZZ")])
    );
    expect(n.devices).toHaveLength(2);
    expect(pos(n, "A").y).not.toBe(pos(n, "B").y);
  });

  it("parte las capas largas en filas de como máximo 12", () => {
    const devices = [dev("R1", "router"), ...Array.from({ length: 30 }, (_, i) => dev(`PC${i + 1}`, "pc"))];
    const links = devices.slice(1).map((d, i) => link(`e${i + 1}`, "R1", d.id));
    const n = layoutNetwork(net(devices, links));
    const perRow = new Map<number, number>();
    for (const d of n.devices) perRow.set(d.position.y, (perRow.get(d.position.y) ?? 0) + 1);
    expect(Math.max(...perRow.values())).toBe(12);
    expect(perRow.size).toBe(4);
  });

  it("respeta las opciones de espaciado y de origen", () => {
    const n = layoutNetwork(net([dev("A"), dev("B")], [link("e1", "A", "B")]), {
      rowSpacing: 200, originX: 10, originY: 20,
    });
    expect(pos(n, "A")).toEqual({ x: 10, y: 20 });
    expect(pos(n, "B")).toEqual({ x: 10, y: 220 });
  });

  it("no modifica la red recibida, y conserva todo lo demás", () => {
    const original = net([dev("R1", "router"), dev("S1")], [link("e1", "R1", "S1")]);
    const antes = JSON.stringify(original);
    const n = layoutNetwork(original);
    expect(JSON.stringify(original)).toBe(antes);
    expect(n.links).toEqual(original.links);
    expect(n.name).toBe("t");
    expect(n.devices.map((d) => [d.id, d.kind, d.label, d.status])).toEqual(
      original.devices.map((d) => [d.id, d.kind, d.label, d.status])
    );
  });

  it("es determinista y idempotente", () => {
    const original = generateRandomNetwork({ switches: 25, extraLinks: 20, seed: 8 });
    const a = layoutNetwork(original);
    expect(JSON.stringify(layoutNetwork(original))).toBe(JSON.stringify(a));
    expect(JSON.stringify(layoutNetwork(a))).toBe(JSON.stringify(a));
  });

  it("nunca encima dos dispositivos, en redes grandes de todo tipo", () => {
    const redes: Network[] = [];
    for (let seed = 1; seed <= 10; seed++) {
      redes.push(generateRandomNetwork({ switches: 10 + seed * 15, extraLinks: seed * 10, seed }));
    }
    for (const pattern of ["star", "tree", "ring", "partialMesh", "campus", "spineLeaf"] as TopologyPattern[]) {
      redes.push(generateTopology({ ...DEFAULT_TOPOLOGY_OPTIONS, pattern, switches: 20, pcs: 90 }).network);
    }
    for (const red of redes) {
      const n = layoutNetwork(red);
      const vistos = new Set<string>();
      for (const d of n.devices) {
        const k = `${d.position.x},${d.position.y}`;
        expect(vistos.has(k)).toBe(false);
        vistos.add(k);
        expect(Number.isInteger(d.position.x) && Number.isInteger(d.position.y)).toBe(true);
      }
    }
  });

  it("deja menos enlaces cruzados que un acomodo en cuadrícula sin orden", () => {
    const switches = Array.from({ length: 6 }, (_, i) => dev(`S${i + 1}`));
    const pcs = Array.from({ length: 6 }, (_, i) => dev(`PC${i + 1}`, "pc"));
    const links: Link[] = [dev("R1", "router")].flatMap(() => switches.map((s, i) => link(`u${i}`, "R1", s.id)));
    pcs.forEach((p, i) => links.push(link(`a${i}`, switches[5 - i].id, p.id)));
    const n = layoutNetwork(net([dev("R1", "router"), ...switches, ...pcs], links));
    for (let i = 0; i < 6; i++) expect(pos(n, `PC${i + 1}`).x).toBe(pos(n, `S${6 - i}`).x);
  });

  it("ordenar por vecinos reduce los cruces de enlaces (redes aleatorias de 14 equipos)", () => {
    const cruces = (n: Network): number => {
      const p = new Map(n.devices.map((d) => [d.id, d.position]));
      const es = n.links
        .filter((l) => p.get(l.source)!.y !== p.get(l.target)!.y)
        .map((l) => {
          const a = p.get(l.source)!;
          const b = p.get(l.target)!;
          return a.y < b.y ? [a, b] : [b, a];
        });
      let total = 0;
      for (let i = 0; i < es.length; i++) {
        for (let j = i + 1; j < es.length; j++) {
          const [a1, b1] = es[i];
          const [a2, b2] = es[j];
          if (a1.y === a2.y && b1.y === b2.y && (a1.x - a2.x) * (b1.x - b2.x) < 0) total++;
        }
      }
      return total;
    };
    let total = 0;
    for (let seed = 1; seed <= 12; seed++) {
      total += cruces(layoutNetwork(generateRandomNetwork({ switches: 14, extraLinks: 10, seed })));
    }
    expect(total <= 50).toBe(true);
  });
});
