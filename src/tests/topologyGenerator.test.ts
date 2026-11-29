import { describe, it, expect } from "vitest";

import {
  DEFAULT_TOPOLOGY_OPTIONS,
  PATTERN_LABELS,
  TOPOLOGY_LIMITS,
  TOPOLOGY_TEMPLATES,
  TopologyError,
  generateTopology,
  getTopologyWarnings,
  speedToCost,
  validateTopologyOptions,
  type TopologyOptions,
  type TopologyPattern,
} from "../core/generator/topologyGenerator";
import type { Network } from "../core/model/network";
import { countComponents } from "../core/utils/graph";
import { validateNetwork } from "../core/validation/validator";
import { runAlgorithm } from "../core/algorithms/registry";

const PATTERNS = Object.keys(PATTERN_LABELS) as TopologyPattern[];
const opts = (o: Partial<TopologyOptions> = {}): TopologyOptions => ({ ...DEFAULT_TOPOLOGY_OPTIONS, ...o });

const degreeOf = (net: Network) => {
  const d = new Map<string, number>(net.devices.map((x) => [x.id, 0]));
  for (const l of net.links) {
    d.set(l.source, (d.get(l.source) ?? 0) + 1);
    d.set(l.target, (d.get(l.target) ?? 0) + 1);
  }
  return d;
};
const count = (net: Network, kind: string) => net.devices.filter((d) => d.kind === kind).length;

describe("speedToCost (F5-4)", () => {
  it("convierte la velocidad a costo como OSPF", () => {
    expect(speedToCost(10_000)).toBe(1);
    expect(speedToCost(1_000)).toBe(10);
    expect(speedToCost(100)).toBe(100);
    expect(speedToCost(10)).toBe(1000);
  });
  it("nunca da menos de 1 y rechaza velocidades inválidas", () => {
    expect(speedToCost(100_000)).toBe(1);
    for (const bad of [0, -5, Number.NaN, Infinity]) expect(() => speedToCost(bad)).toThrow();
  });
});

describe("cada patrón da una red válida y conexa (F5-2, F5-3)", () => {
  for (const pattern of PATTERNS) {
    for (const extra of [{}, { routers: 0 }, { routers: 1, switches: 7 }, { switches: 12, pcs: 40, servers: 5, accessPoints: 5 }]) {
      it(`${pattern} ${JSON.stringify(extra)}`, () => {
        const { network } = generateTopology(opts({ pattern, ...extra }));
        expect(countComponents(network)).toBe(1);
        expect(validateNetwork(network)).toEqual([]);
        const ids = network.devices.map((d) => d.id);
        expect(new Set(ids).size).toBe(ids.length);
      });
    }
  }

  it("estrella: todos los equipos de red cuelgan del primero", () => {
    const { network } = generateTopology(opts({ pattern: "star", redundancy: 0, routers: 1, switches: 5, pcs: 0, servers: 0, accessPoints: 0 }));
    expect(network.links).toHaveLength(5);
    expect(network.links.every((l) => l.source === "R1")).toBe(true);
  });

  it("árbol y estrella sin redundancia no tienen ciclos", () => {
    for (const pattern of ["star", "tree"] as const) {
      const { network, stats } = generateTopology(opts({ pattern, redundancy: 0 }));
      expect(network.links).toHaveLength(network.devices.length - 1);
      expect(stats.cycles).toBe(0);
    }
  });

  it("árbol: ningún equipo de red tiene más de 3 hijos", () => {
    const { network } = generateTopology(opts({ pattern: "tree", redundancy: 0, routers: 1, switches: 30, pcs: 0, servers: 0, accessPoints: 0 }));
    const hijos = new Map<string, number>();
    for (const l of network.links) hijos.set(l.source, (hijos.get(l.source) ?? 0) + 1);
    expect(Math.max(...hijos.values())).toBe(3);
  });

  it("anillo: cada equipo de red tiene exactamente 2 enlaces de red", () => {
    const { network } = generateTopology(opts({ pattern: "ring", redundancy: 0, routers: 0, switches: 6, pcs: 0, servers: 0, accessPoints: 0 }));
    expect(network.links).toHaveLength(6);
    for (const d of degreeOf(network).values()) expect(d).toBe(2);
  });

  it("anillo de 2 equipos es un solo enlace", () => {
    const { network } = generateTopology(opts({ pattern: "ring", redundancy: 0, routers: 0, switches: 2, pcs: 0, servers: 0, accessPoints: 0 }));
    expect(network.links).toHaveLength(1);
  });

  it("malla parcial tiene ciclos incluso sin redundancia", () => {
    const { stats } = generateTopology(opts({ pattern: "partialMesh", redundancy: 0 }));
    expect(stats.cycles > 0).toBe(true);
  });

  it("un solo dispositivo de red con equipos conectados", () => {
    const { network } = generateTopology(opts({ pattern: "star", routers: 0, switches: 1, pcs: 3, servers: 0, accessPoints: 0, redundancy: 0 }));
    expect(network.links).toHaveLength(3);
    expect(countComponents(network)).toBe(1);
  });

  it("todos los parámetros mínimos: un solo router", () => {
    const { network } = generateTopology(opts({ routers: 1, switches: 0, pcs: 0, servers: 0, accessPoints: 0, pattern: "star" }));
    expect(network.devices).toHaveLength(1);
    expect(network.links).toHaveLength(0);
  });
});

describe("patrón campus (F5-3)", () => {
  const base = opts({ pattern: "campus", routers: 2, switches: 8, pcs: 0, servers: 0, accessPoints: 0, redundancy: 0 });

  it("genera ciclos a propósito, incluso sin redundancia", () => {
    const { stats, network } = generateTopology(base);
    expect(stats.cycles > 0).toBe(true);
    expect(network.links.length > network.devices.length - 1).toBe(true);
  });

  it("cada switch sube por dos enlaces distintos (doble enlace de subida)", () => {
    const { network } = generateTopology(base);
    const deg = degreeOf(network);
    for (const d of network.devices.filter((x) => x.kind === "switch")) {
      expect((deg.get(d.id) ?? 0) >= 2).toBe(true);
    }
  });

  it("cada switch de distribución sube a DOS routers distintos y cada switch de acceso a DOS de distribución", () => {
    const { network } = generateTopology(base);
    const kinds = new Map(network.devices.map((d) => [d.id, d.kind]));
    const vecinos = (id: string) =>
      network.links.filter((l) => l.source === id || l.target === id).map((l) => (l.source === id ? l.target : l.source));
    const switches = network.devices.filter((d) => d.kind === "switch").map((d) => d.id);
    const distribucion = switches.filter((id) => vecinos(id).some((v) => kinds.get(v) === "router"));
    const acceso = switches.filter((id) => !distribucion.includes(id));
    expect(distribucion).toHaveLength(2);
    expect(acceso).toHaveLength(6);
    for (const id of distribucion) {
      expect(vecinos(id).filter((v) => kinds.get(v) === "router")).toHaveLength(2);
    }
    for (const id of acceso) {
      const arriba = vecinos(id).filter((v) => distribucion.includes(v));
      expect(arriba).toHaveLength(2);
    }
  });

  it("los dos enlaces de subida de un switch van a equipos distintos", () => {
    const { network } = generateTopology(base);
    const vecinos = (id: string) =>
      network.links.filter((l) => l.source === id || l.target === id).map((l) => (l.source === id ? l.target : l.source));
    for (const d of network.devices.filter((x) => x.kind === "switch")) {
      const v = vecinos(d.id);
      expect(new Set(v).size).toBe(v.length);
    }
  });

  it("sin routers, los primeros switches hacen de núcleo", () => {
    const { network, stats } = generateTopology(opts({ pattern: "campus", routers: 0, switches: 8, pcs: 0, servers: 0, accessPoints: 0, redundancy: 0 }));
    expect(countComponents(network)).toBe(1);
    expect(stats.cycles > 0).toBe(true);
  });

  it("con el mínimo (3 equipos) también hay un ciclo", () => {
    const { stats } = generateTopology(opts({ pattern: "campus", routers: 1, switches: 2, pcs: 0, servers: 0, accessPoints: 0, redundancy: 0 }));
    expect(stats.cycles).toBe(1);
  });

  it("los enlaces de núcleo cuestan menos que los de acceso", () => {
    const { network } = generateTopology(base);
    const core = network.links.find((l) => l.source === "R1" && l.target === "R2")!;
    expect(core.cost).toBe(1);
    expect(network.links.some((l) => l.cost === 100)).toBe(true); // subida de respaldo
  });
});

describe("redundancia (F5-4)", () => {
  for (const pattern of PATTERNS) {
    it(`${pattern}: a mayor redundancia, más enlaces`, () => {
      const counts = ([0, 1, 2, 3] as const).map((redundancy) =>
        generateTopology(opts({ pattern, redundancy, routers: 2, switches: 10, pcs: 10, servers: 0, accessPoints: 0, seed: 5 })).network.links.length
      );
      for (let i = 1; i < counts.length; i++) expect(counts[i] >= counts[i - 1]).toBe(true);
      expect(counts[3] > counts[0]).toBe(true);
    });
  }

  it("la red con más redundancia contiene todos los enlaces de la de menos (mismo orden)", () => {
    const key = (n: Network) => new Set(n.links.map((l) => [l.source, l.target].sort().join("|")));
    const baja = key(generateTopology(opts({ pattern: "ring", redundancy: 1, seed: 9 })).network);
    const alta = key(generateTopology(opts({ pattern: "ring", redundancy: 3, seed: 9 })).network);
    for (const k of baja) expect(alta.has(k)).toBe(true);
  });

  it("nivel 0 no agrega enlaces extra a un anillo ni a un árbol", () => {
    expect(generateTopology(opts({ pattern: "ring", redundancy: 0 })).stats.extraLinks).toBe(0);
    expect(generateTopology(opts({ pattern: "tree", redundancy: 0 })).stats.extraLinks).toBe(0);
  });

  it("no inventa enlaces repetidos ni a sí mismo, aunque la red ya sea casi completa", () => {
    const { network } = generateTopology(opts({ pattern: "ring", routers: 0, switches: 5, pcs: 0, servers: 0, accessPoints: 0, redundancy: 3 }));
    const keys = network.links.map((l) => [l.source, l.target].sort().join("|"));
    expect(new Set(keys).size).toBe(keys.length);
    expect(network.links.every((l) => l.source !== l.target)).toBe(true);
    expect(network.links.length <= 10).toBe(true);
  });
});

describe("costos (F5-4)", () => {
  it("según la velocidad: costos de la tabla 1, 10, 100", () => {
    const { network } = generateTopology(opts({ costMode: "speed" }));
    for (const l of network.links) expect([1, 10, 100].includes(l.cost)).toBe(true);
  });

  it("aleatorios: entre 1 y 10, y no cambian la estructura de la red", () => {
    const speed = generateTopology(opts({ costMode: "speed", pattern: "partialMesh", seed: 4 })).network;
    const random = generateTopology(opts({ costMode: "random", pattern: "partialMesh", seed: 4 })).network;
    expect(random.links.every((l) => l.cost >= 1 && l.cost <= 10 && Number.isInteger(l.cost))).toBe(true);
    expect(random.links.map((l) => [l.source, l.target])).toEqual(speed.links.map((l) => [l.source, l.target]));
  });

  it("los servidores usan enlaces de 10 Gbps (costo 1) y los PCs de 1 Gbps (costo 10)", () => {
    const { network } = generateTopology(opts({ pcs: 3, servers: 2, accessPoints: 0 }));
    const costTo = (id: string) => network.links.find((l) => l.target === id)!.cost;
    expect(costTo("SRV1")).toBe(1);
    expect(costTo("PC1")).toBe(10);
  });
});

describe("equipos finales y puertos (F5-5)", () => {
  it("crea exactamente las cantidades pedidas, con ids y etiquetas correctos", () => {
    const { network } = generateTopology(opts({ routers: 2, switches: 3, pcs: 7, servers: 2, accessPoints: 4 }));
    expect(count(network, "router")).toBe(2);
    expect(count(network, "switch")).toBe(3);
    expect(count(network, "pc")).toBe(7);
    expect(count(network, "server")).toBe(2);
    expect(count(network, "accessPoint")).toBe(4);
    expect(network.devices.find((d) => d.id === "SRV2")?.label).toBe("SRV2");
    expect(network.devices.find((d) => d.id === "S1")?.label).toBe("SW1");
  });

  it("los equipos finales tienen un solo enlace, y hacia un switch", () => {
    const { network } = generateTopology(opts({ pcs: 12, servers: 3, accessPoints: 3 }));
    const deg = degreeOf(network);
    const kinds = new Map(network.devices.map((d) => [d.id, d.kind]));
    for (const d of network.devices.filter((x) => ["pc", "server", "accessPoint"].includes(x.kind))) {
      expect(deg.get(d.id)).toBe(1);
      const link = network.links.find((l) => l.target === d.id || l.source === d.id)!;
      const other = link.source === d.id ? link.target : link.source;
      expect(kinds.get(other)).toBe("switch");
    }
  });

  for (const pattern of PATTERNS) {
    it(`${pattern}: ningún switch pasa del máximo de puertos`, () => {
      for (const ports of [4, 8, 24]) {
        for (let seed = 1; seed <= 6; seed++) {
          let net: Network;
          try {
            net = generateTopology(opts({ pattern, portsPerSwitch: ports, switches: 10, routers: 2, pcs: 12, servers: 2, accessPoints: 2, redundancy: 3, seed })).network;
          } catch (error) {
            expect(error instanceof TopologyError).toBe(true); // si no cabe, avisa; nunca se pasa
            continue;
          }
          const deg = degreeOf(net);
          for (const d of net.devices.filter((x) => x.kind === "switch")) {
            expect((deg.get(d.id) ?? 0) <= ports).toBe(true);
          }
        }
      }
    });
  }

  it("llena los puertos justos: caben exactamente los equipos que hay lugar", () => {
    // 1 router + 2 switches (campus: 1 distribución + 1 acceso) de 8 puertos
    const r = generateTopology(opts({ pattern: "star", routers: 1, switches: 2, pcs: 14, servers: 0, accessPoints: 0, portsPerSwitch: 8, redundancy: 0 }));
    const deg = degreeOf(r.network);
    expect(deg.get("S1")).toBe(8);
    expect(deg.get("S2")).toBe(8);
    expect(r.stats.freePorts).toBe(0);
  });

  it("reparte los equipos entre los switches (no los apila en uno)", () => {
    const { network } = generateTopology(opts({ pattern: "star", routers: 1, switches: 4, pcs: 8, servers: 0, accessPoints: 0, redundancy: 0 }));
    const perSwitch = new Map<string, number>();
    for (const l of network.links.filter((x) => x.target.startsWith("PC"))) perSwitch.set(l.source, (perSwitch.get(l.source) ?? 0) + 1);
    expect([...perSwitch.values()]).toEqual([2, 2, 2, 2]);
  });

  it("si no caben, avisa con un mensaje claro", () => {
    expect(() => generateTopology(opts({ pattern: "ring", routers: 0, switches: 2, pcs: 8, servers: 0, accessPoints: 0, portsPerSwitch: 4, redundancy: 0 }))).toThrow(/puertos/);
  });

  it("la estrella con un switch al centro avisa si le faltan puertos", () => {
    expect(() => generateTopology(opts({ pattern: "star", routers: 0, switches: 10, pcs: 0, servers: 0, accessPoints: 0, portsPerSwitch: 4 }))).toThrow(/SW1 necesitaría más de 4 puertos/);
  });

  it("la redundancia solo usa los puertos que sobran después de los equipos finales", () => {
    // anillo de 4 switches de 6 puertos: quedan 16 libres; con 14 PCs solo cabe UN enlace extra (gasta 2)
    const { network, stats } = generateTopology(
      opts({ pattern: "ring", routers: 0, switches: 4, pcs: 14, servers: 0, accessPoints: 0, portsPerSwitch: 6, redundancy: 3, seed: 3 })
    );
    expect(stats.extraLinks).toBe(1);
    expect(stats.freePorts).toBe(0);
    expect(count(network, "pc")).toBe(14);
  });

  it("la redundancia no se come los puertos que necesitan los equipos", () => {
    // sin redundancia caben; con redundancia alta tampoco debe quitarles lugar
    const base = { pattern: "ring" as const, routers: 0, switches: 4, pcs: 10, servers: 0, accessPoints: 0, portsPerSwitch: 6, seed: 3 };
    expect(() => generateTopology(opts({ ...base, redundancy: 0 }))).not.toThrow();
    expect(() => generateTopology(opts({ ...base, redundancy: 3 }))).not.toThrow();
    const { network } = generateTopology(opts({ ...base, redundancy: 3 }));
    expect(count(network, "pc")).toBe(10);
  });

  it("sin switches, los equipos se conectan a los routers", () => {
    const { network } = generateTopology(opts({ pattern: "star", routers: 2, switches: 0, pcs: 5, servers: 0, accessPoints: 0 }));
    expect(count(network, "pc")).toBe(5);
    expect(countComponents(network)).toBe(1);
  });
});

describe("determinismo (semilla)", () => {
  it("la misma semilla da exactamente la misma red", () => {
    for (const pattern of PATTERNS) {
      const a = JSON.stringify(generateTopology(opts({ pattern, seed: 77 })));
      const b = JSON.stringify(generateTopology(opts({ pattern, seed: 77 })));
      expect(a).toBe(b);
    }
  });

  it("semillas distintas dan redes distintas (malla parcial)", () => {
    const keys = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      keys.add(JSON.stringify(generateTopology(opts({ pattern: "partialMesh", seed, switches: 8 })).network.links.map((l) => [l.source, l.target])));
    }
    expect(keys.size > 3).toBe(true);
  });

  it("la redundancia elige enlaces distintos según la semilla", () => {
    const keys = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) {
      const { network } = generateTopology(opts({ pattern: "ring", routers: 0, switches: 10, pcs: 0, servers: 0, accessPoints: 0, redundancy: 3, seed }));
      keys.add(JSON.stringify(network.links.slice(10).map((l) => [l.source, l.target])));
    }
    expect(keys.size > 3).toBe(true);
  });

  it("no modifica las opciones recibidas", () => {
    const o = opts({ seed: 3 });
    const antes = JSON.stringify(o);
    generateTopology(o);
    expect(JSON.stringify(o)).toBe(antes);
  });
});

describe("acomodo", () => {
  it("ningún dispositivo se encima con otro", () => {
    for (const pattern of PATTERNS) {
      const { network } = generateTopology(opts({ pattern, routers: 2, switches: 9, pcs: 30, servers: 4, accessPoints: 6 }));
      const seen = new Set<string>();
      for (const d of network.devices) {
        const k = `${d.position.x},${d.position.y}`;
        expect(seen.has(k)).toBe(false);
        seen.add(k);
        expect(Number.isFinite(d.position.x) && Number.isFinite(d.position.y)).toBe(true);
      }
    }
  });

  it("una fila de 12 se queda dentro del ancho esperado (no se corre por las filas largas)", () => {
    const { network } = generateTopology(opts({ pattern: "star", routers: 1, switches: 0, pcs: 30, servers: 0, accessPoints: 0, redundancy: 0 }));
    for (const d of network.devices) {
      expect(d.position.x >= 100 && d.position.x <= 100 + 11 * 150).toBe(true);
    }
  });

  it("los routers quedan arriba y los equipos finales abajo", () => {
    const { network } = generateTopology(opts({ pattern: "campus", routers: 2, switches: 6, pcs: 6, servers: 0, accessPoints: 0 }));
    const y = (id: string) => network.devices.find((d) => d.id === id)!.position.y;
    expect(y("R1")).toBeLessThan(y("S1"));
    expect(y("S1")).toBeLessThan(y("PC1"));
  });

  it("una fila larga se parte en varias (máx. 12 por fila)", () => {
    const { network } = generateTopology(opts({ pattern: "star", routers: 1, switches: 0, pcs: 30, servers: 0, accessPoints: 0, redundancy: 0 }));
    const perRow = new Map<number, number>();
    for (const d of network.devices) perRow.set(d.position.y, (perRow.get(d.position.y) ?? 0) + 1);
    expect(Math.max(...perRow.values())).toBe(12);
  });
});

describe("las redes generadas funcionan con los algoritmos", () => {
  for (const pattern of PATTERNS) {
    it(`${pattern}: Prim y Kruskal dan el mismo costo`, () => {
      const { network } = generateTopology(opts({ pattern, switches: 8, pcs: 10 }));
      expect(runAlgorithm("prim", network).totalCost).toBe(runAlgorithm("kruskal", network).totalCost);
    });
  }

  it("en capa 3 los routers del campus se alcanzan entre sí", () => {
    const { network } = generateTopology(opts({ pattern: "campus", routers: 3, switches: 6 }));
    const r = runAlgorithm("dijkstra", network, { startNodeId: "R1" });
    expect(r.isConnected).toBe(true);
    expect(r.routing!.distances["R3"]).not.toBeNull();
  });
});

describe("validateTopologyOptions (F5-1)", () => {
  it("las opciones por defecto son válidas", () => {
    expect(validateTopologyOptions(DEFAULT_TOPOLOGY_OPTIONS)).toEqual({});
  });

  it("cantidades: enteros entre 0 y el máximo", () => {
    expect(validateTopologyOptions(opts({ routers: Number.NaN })).routers).toMatch(/número entero/);
    expect(validateTopologyOptions(opts({ switches: 2.5 })).switches).toMatch(/número entero/);
    expect(validateTopologyOptions(opts({ pcs: -1 })).pcs).toMatch(/negativo/);
    expect(validateTopologyOptions(opts({ servers: 201 })).servers).toMatch(/máximo/);
    expect(validateTopologyOptions(opts({ accessPoints: Infinity })).accessPoints).toBeDefined();
  });

  it("puertos y semilla", () => {
    expect(validateTopologyOptions(opts({ portsPerSwitch: 3 })).portsPerSwitch).toMatch(/entre 4 y 64/);
    expect(validateTopologyOptions(opts({ portsPerSwitch: 65 })).portsPerSwitch).toBeDefined();
    expect(validateTopologyOptions(opts({ portsPerSwitch: Number.NaN })).portsPerSwitch).toBeDefined();
    expect(validateTopologyOptions(opts({ seed: -1 })).seed).toBeDefined();
    expect(validateTopologyOptions(opts({ seed: 1.5 })).seed).toBeDefined();
    expect(validateTopologyOptions(opts({ seed: 0 })).seed).toBeUndefined();
  });

  it("total: no vacío, no más de 200 y con algo que conecte", () => {
    expect(validateTopologyOptions(opts({ routers: 0, switches: 0, pcs: 0, servers: 0, accessPoints: 0 })).total).toMatch(/al menos un dispositivo/);
    expect(validateTopologyOptions(opts({ routers: 0, switches: 0, pcs: 5, servers: 0, accessPoints: 0 })).total).toMatch(/router o un switch/);
    expect(validateTopologyOptions(opts({ switches: 100, pcs: 100, routers: 1, servers: 0, accessPoints: 0 })).total).toMatch(/máximo es 200/);
    expect(validateTopologyOptions(opts({ switches: 100, pcs: 99, routers: 1, servers: 0, accessPoints: 0 })).total).toBeUndefined();
    expect(TOPOLOGY_LIMITS.maxDevices).toBe(200);
  });

  it("campus necesita 3 equipos de red", () => {
    expect(validateTopologyOptions(opts({ pattern: "campus", routers: 1, switches: 1 })).pattern).toMatch(/al menos 3/);
    expect(validateTopologyOptions(opts({ pattern: "star", routers: 1, switches: 1 })).pattern).toBeUndefined();
  });

  it("avisa de antemano si ni siquiera hay puertos suficientes", () => {
    const e = validateTopologyOptions(opts({ switches: 2, portsPerSwitch: 4, pcs: 20, servers: 0, accessPoints: 0 }));
    expect(e.portsPerSwitch).toMatch(/caben como máximo 8/);
  });

  it("patrón o redundancia desconocidos", () => {
    expect(validateTopologyOptions(opts({ pattern: "x" as never })).pattern).toBeDefined();
    expect(validateTopologyOptions(opts({ redundancy: 7 as never })).redundancy).toBeDefined();
  });

  it("generateTopology no genera si hay errores de validación", () => {
    expect(() => generateTopology(opts({ pcs: -2 }))).toThrow(TopologyError);
    expect(() => generateTopology(opts({ routers: 0, switches: 0, pcs: 0, servers: 0, accessPoints: 0 }))).toThrow(/al menos un dispositivo/);
  });

  it("200 dispositivos se generan sin problema y rápido", () => {
    const t = Date.now();
    const { network } = generateTopology(opts({ pattern: "campus", routers: 4, switches: 36, pcs: 140, servers: 10, accessPoints: 10, portsPerSwitch: 24 }));
    expect(network.devices).toHaveLength(200);
    expect(countComponents(network)).toBe(1);
    expect(Date.now() - t < 1500).toBe(true);
  });
});

describe("patrón data center (spine-leaf)", () => {
  const base = opts({ pattern: "spineLeaf", routers: 3, switches: 6, pcs: 0, servers: 12, accessPoints: 0, redundancy: 0, portsPerSwitch: 32 });

  it("cada leaf se conecta a todos los spine (los routers)", () => {
    const { network } = generateTopology(base);
    for (const leaf of network.devices.filter((d) => d.kind === "switch")) {
      const spines = network.links
        .filter((l) => l.source === leaf.id || l.target === leaf.id)
        .map((l) => (l.source === leaf.id ? l.target : l.source))
        .filter((id) => id.startsWith("R"));
      expect(spines.sort()).toEqual(["R1", "R2", "R3"]);
    }
  });

  it("los spine no se conectan entre sí y los servidores cuelgan de los leaf", () => {
    const { network } = generateTopology(base);
    expect(network.links.some((l) => l.source.startsWith("R") && l.target.startsWith("R"))).toBe(false);
    const servers = network.links.filter((l) => l.target.startsWith("SRV"));
    expect(servers).toHaveLength(12);
    expect(servers.every((l) => l.source.startsWith("S") && !l.source.startsWith("SRV"))).toBe(true);
  });

  it("con 2 o más spine hay ciclos; con 1 solo es un árbol", () => {
    expect(generateTopology(base).stats.cycles > 0).toBe(true);
    expect(generateTopology(opts({ ...base, routers: 1 })).stats.cycles).toBe(0);
  });

  it("sin routers, los primeros switches hacen de spine (2) y el resto de leaf", () => {
    const { network } = generateTopology(opts({ ...base, routers: 0, switches: 5, servers: 6 }));
    expect(countComponents(network)).toBe(1);
    const grado = (id: string) => network.links.filter((l) => l.source === id || l.target === id).length;
    expect(grado("S1")).toBe(3); // un spine: conectado a los 3 leaf
    expect(grado("S3")).toBe(2 + 2); // un leaf: 2 spine + 2 servidores
  });

  it("avisa si los puertos de un leaf no alcanzan para spine + servidores", () => {
    expect(() => generateTopology(opts({ ...base, routers: 4, switches: 2, servers: 40, portsPerSwitch: 10 }))).toThrow(/puertos/);
  });

  it("necesita al menos 3 equipos de red", () => {
    expect(validateTopologyOptions(opts({ pattern: "spineLeaf", routers: 1, switches: 1 })).pattern).toMatch(/spine-leaf necesita al menos 3/);
    expect(validateTopologyOptions(opts({ pattern: "spineLeaf", routers: 0, switches: 2 })).pattern).toBeDefined();
    expect(validateTopologyOptions(opts({ pattern: "spineLeaf", routers: 0, switches: 3, pcs: 0 })).pattern).toBeUndefined();
  });
});

describe("plantillas (F5-8)", () => {
  it("hay tres: oficina pequeña, campus y data center", () => {
    expect(TOPOLOGY_TEMPLATES.map((t) => t.id)).toEqual(["small-office", "campus", "data-center"]);
    expect(TOPOLOGY_TEMPLATES.map((t) => t.label)).toEqual(["Oficina pequeña", "Campus", "Data center"]);
  });

  for (const template of TOPOLOGY_TEMPLATES) {
    it(`${template.label}: opciones válidas, sin avisos graves y red conexa`, () => {
      expect(validateTopologyOptions(template.options)).toEqual({});
      const { network } = generateTopology(template.options);
      expect(countComponents(network)).toBe(1);
      expect(validateNetwork(network)).toEqual([]);
      const o = template.options;
      expect(count(network, "router")).toBe(o.routers);
      expect(count(network, "switch")).toBe(o.switches);
      expect(count(network, "pc")).toBe(o.pcs);
      expect(count(network, "server")).toBe(o.servers);
      expect(count(network, "accessPoint")).toBe(o.accessPoints);
      expect(template.description.length > 10).toBe(true);
    });
  }

  it("la oficina pequeña no tiene ciclos y el campus y el data center sí", () => {
    const stats = (id: string) => generateTopology(TOPOLOGY_TEMPLATES.find((t) => t.id === id)!.options).stats;
    expect(stats("small-office").cycles).toBe(0);
    expect(stats("campus").cycles > 0).toBe(true);
    expect(stats("data-center").cycles > 0).toBe(true);
  });

  it("siempre dan la misma red", () => {
    for (const t of TOPOLOGY_TEMPLATES) {
      expect(JSON.stringify(generateTopology(t.options))).toBe(JSON.stringify(generateTopology(t.options)));
    }
  });
});

describe("avisos (F5-7)", () => {
  const sin = (o: Partial<TopologyOptions>) => getTopologyWarnings(opts(o));

  it("las opciones por defecto casi no tienen avisos", () => {
    expect(sin({}).length).toBe(0);
  });
  it("sin routers o con uno solo, avisa de la capa 3", () => {
    expect(sin({ routers: 0 }).some((w) => /capa 3/.test(w))).toBe(true);
    expect(sin({ routers: 1 }).some((w) => /un solo router/.test(w))).toBe(true);
  });
  it("estrella o árbol sin redundancia: no habrá ciclos", () => {
    expect(sin({ pattern: "star", redundancy: 0 }).some((w) => /no tendrá ciclos/.test(w))).toBe(true);
    expect(sin({ pattern: "tree", redundancy: 0 }).some((w) => /no tendrá ciclos/.test(w))).toBe(true);
    expect(sin({ pattern: "star", redundancy: 1 }).some((w) => /no tendrá ciclos/.test(w))).toBe(false);
    expect(sin({ pattern: "ring", redundancy: 0 }).some((w) => /no tendrá ciclos/.test(w))).toBe(false);
  });
  it("muchos dispositivos: avisa que el lienzo puede ir lento", () => {
    expect(sin({ switches: 10, pcs: 150 }).some((w) => /lento/.test(w))).toBe(true);
    expect(sin({ pcs: 20 }).some((w) => /lento/.test(w))).toBe(false);
  });
  it("casi sin puertos libres", () => {
    expect(sin({ switches: 2, portsPerSwitch: 24, pcs: 40, servers: 0, accessPoints: 0 }).some((w) => /puertos/.test(w))).toBe(true);
  });
  it("con opciones inválidas no inventa avisos (ya hay errores)", () => {
    expect(getTopologyWarnings(opts({ pcs: -1 }))).toEqual([]);
  });
});

describe("propiedades que siempre deben cumplirse (F5-9)", () => {
  const rnd = (seed: number) => {
    let x = seed * 2654435761 % 4294967296;
    return (max: number) => {
      x = (x * 1664525 + 1013904223) % 4294967296;
      return Math.floor((x / 4294967296) * (max + 1));
    };
  };

  it("en 400 combinaciones al azar: o avisa con TopologyError, o la red es conexa, exacta, determinista y respeta los puertos", () => {
    let generadas = 0;
    let rechazadas = 0;
    for (let i = 1; i <= 400; i++) {
      const r = rnd(i);
      const o: TopologyOptions = {
        routers: r(4),
        switches: r(14),
        pcs: r(40),
        servers: r(8),
        accessPoints: r(8),
        pattern: PATTERNS[r(PATTERNS.length - 1)],
        redundancy: r(3) as 0 | 1 | 2 | 3,
        portsPerSwitch: 4 + r(28),
        costMode: r(1) === 0 ? "speed" : "random",
        seed: r(100000),
      };
      const errores = validateTopologyOptions(o);
      let result;
      try {
        result = generateTopology(o);
      } catch (error) {
        expect(error instanceof TopologyError).toBe(true);
        rechazadas++;
        continue;
      }
      generadas++;
      expect(Object.keys(errores)).toEqual([]);
      const { network } = result;

      expect(countComponents(network)).toBe(1);
      expect(validateNetwork(network)).toEqual([]);
      expect(network.devices.length <= TOPOLOGY_LIMITS.maxDevices).toBe(true);
      expect(count(network, "router")).toBe(o.routers);
      expect(count(network, "switch")).toBe(o.switches);
      expect(count(network, "pc")).toBe(o.pcs);
      expect(count(network, "server")).toBe(o.servers);
      expect(count(network, "accessPoint")).toBe(o.accessPoints);

      const grado = degreeOf(network);
      for (const d of network.devices.filter((x) => x.kind === "switch")) {
        expect((grado.get(d.id) ?? 0) <= o.portsPerSwitch).toBe(true);
      }
      for (const l of network.links) {
        expect(Number.isInteger(l.cost) && l.cost >= 1).toBe(true);
        expect(l.source !== l.target).toBe(true);
      }
      const claves = network.links.map((l) => [l.source, l.target].sort().join("|"));
      expect(new Set(claves).size).toBe(claves.length);
      expect(result.stats.cycles).toBe(network.links.length - network.devices.length + 1);

      expect(JSON.stringify(generateTopology(o))).toBe(JSON.stringify(result));
    }
    expect(generadas > 250).toBe(true);
    expect(rechazadas > 0).toBe(true);
  });
});
