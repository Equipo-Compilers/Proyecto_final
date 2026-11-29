
import type { Network } from "../model/network";
import type {
  AlgorithmId,
  AlgorithmResult,
  AlgorithmStep,
  AnalysisMode,
  RoutingData,
} from "../model/algorithmResult";
import type { KruskalEdge, KruskalGraph } from "../model/kruskalModel";
import type { BellmanFordRound } from "../model/bellmanFordModel";
import { countComponents } from "../utils/graph";
import { networkForLayer } from "../utils/layers";
import { executeBellmanFord } from "./bellmanFord";
import { executeDijkstra } from "./dijkstra";
import { executeKruskal } from "./kruskal";
import { executePrim } from "./prim";

export interface RunOptions {
  recordSteps?: boolean;
  startNodeId?: string;
}

export interface BenchmarkRunOutput {
  totalCost: number;
  selectedLinks: number;
  distanceSum?: number;
}

export interface AlgorithmDefinition {
  id: AlgorithmId;
  name: string;
  description: string;
  complexity: string;
  layer: AnalysisMode;
  needsStartNode: boolean;
  startNodeLabel: string;
  run: (network: Network, options?: RunOptions) => AlgorithmResult;
  prepareBenchmark: (
    network: Network,
    options?: RunOptions
  ) => () => BenchmarkRunOutput;
}

function buildGraph(network: Network) {
  const linkByEdge = new Map<KruskalEdge, string>();

  const edges: KruskalEdge[] = network.links.map((link) => {
    const edge: KruskalEdge = {
      source: link.source,
      target: link.target,
      weight: link.cost,
    };

    linkByEdge.set(edge, link.id);
    return edge;
  });

  const graph: KruskalGraph = {
    nodes: network.devices.map((d) => ({
      id: d.id,
      label: d.label,
    })),
    edges,
  };

  return { graph, linkByEdge };
}

function sumOfDistances(
  distances: Record<string, number | null>
): number {
  let sum = 0;

  for (const d of Object.values(distances)) {
    if (d !== null) sum += d;
  }

  return sum;
}

function resolveStartNode(
  network: Network,
  wanted?: string
): string | undefined {
  if (wanted && network.devices.some((d) => d.id === wanted)) {
    return wanted;
  }

  return network.devices[0]?.id;
}

interface FinishExtras {
  startNodeId?: string;
  routing?: RoutingData;
  bellmanFordRounds?: BellmanFordRound[];
}

function finish(
  algorithmId: AlgorithmId,
  network: Network,
  selectedLinkIds: string[],
  totalCost: number,
  steps: AlgorithmStep[],
  extras: FinishExtras = {}
): AlgorithmResult {
  const selected = new Set(selectedLinkIds);
  const componentCount = countComponents(network);

  const result: AlgorithmResult = {
    algorithmId,
    selectedLinkIds,
    discardedLinkIds: network.links
      .filter((l) => !selected.has(l.id))
      .map((l) => l.id),
    totalCost,
    isConnected: componentCount <= 1,
    componentCount,
    steps,
  };

  if (extras.startNodeId !== undefined) {
    result.startNodeId = extras.startNodeId;
  }

  if (extras.routing !== undefined) {
    result.routing = extras.routing;
  }

  if (extras.bellmanFordRounds !== undefined) {
    result.bellmanFordRounds = extras.bellmanFordRounds;
  }

  return result;
}

function runKruskal(
  network: Network,
  options: RunOptions = {}
): AlgorithmResult {
  const { graph, linkByEdge } = buildGraph(network);

  const raw = executeKruskal(
    { graph },
    { recordSteps: options.recordSteps ?? true }
  );

  const idOf = (edge: KruskalEdge) =>
    linkByEdge.get(edge) as string;

  const steps: AlgorithmStep[] = raw.steps.map((s) => ({
    stepNumber: s.stepNumber,
    linkId: idOf(s.evaluatedEdge),
    decision: s.decision,
    acceptedLinkIds: s.acceptedEdges.map(idOf),
    totalCost: s.totalCost,
    explanation: s.explanation,
  }));

  return finish(
    "kruskal",
    network,
    raw.mstEdges.map(idOf),
    raw.totalCost,
    steps
  );
}

/* =========================================================
   PRIM: REGISTRO DE INFORMACIÓN PARA LA SIMULACIÓN VISUAL
========================================================= */

function runPrim(
  network: Network,
  options: RunOptions = {}
): AlgorithmResult {
  const startNode = resolveStartNode(
    network,
    options.startNodeId
  );

  if (startNode === undefined) {
    return finish("prim", network, [], 0, []);
  }

  const { graph, linkByEdge } = buildGraph(network);

  const raw = executePrim({
    graph,
    startNode,
  });

  const idOf = (edge: KruskalEdge) =>
    linkByEdge.get(edge) as string;

  const steps: AlgorithmStep[] = [];
  const acceptedEdges: KruskalEdge[] = [];

  if (options.recordSteps !== false) {
    raw.steps.forEach((s) => {
      if (s.selectedEdge === null) return;

      acceptedEdges.push(s.selectedEdge);

      steps.push({
        stepNumber: s.stepNumber,
        linkId: idOf(s.selectedEdge),
        decision: "accepted",

        acceptedLinkIds: acceptedEdges.map(idOf),

        totalCost: s.totalCost,
        explanation: s.explanation,

        // Nodo que está procesando Prim.
        currentNodeId: s.currentNode,

        // Nodos que ya forman parte del árbol.
        visitedNodeIds: [...s.visitedNodes],

        // Enlaces que Prim está considerando.
        candidateLinkIds: s.candidateEdges.map(idOf),
      });
    });
  }

  return finish(
    "prim",
    network,
    raw.mstEdges.map(idOf),
    raw.totalCost,
    steps,
    { startNodeId: startNode }
  );
}

function runDijkstra(
  network: Network,
  options: RunOptions = {}
): AlgorithmResult {
  const routers = networkForLayer(network, "layer3");
  const source = resolveStartNode(
    routers,
    options.startNodeId
  );

  if (source === undefined) {
    return finish("dijkstra", routers, [], 0, []);
  }

  const { graph, linkByEdge } = buildGraph(routers);

  const raw = executeDijkstra(
    { graph, sourceNode: source },
    { recordSteps: options.recordSteps ?? true }
  );

  const idOf = (edge: KruskalEdge) =>
    linkByEdge.get(edge) as string;

  const selectedLinkIds = raw.shortestPathEdges.map(idOf);

  const steps: AlgorithmStep[] = [];

  let treeEdgesSoFar = 0;
  let cost = 0;

  for (const s of raw.steps) {
    if (s.treeEdge === null) continue;

    treeEdgesSoFar++;
    cost += s.treeEdge.weight;

    steps.push({
      stepNumber: steps.length + 1,
      linkId: idOf(s.treeEdge),
      decision: "accepted",
      acceptedLinkIds: selectedLinkIds.slice(
        0,
        treeEdgesSoFar
      ),
      totalCost: cost,
      explanation: s.explanation,
    });
  }

  return finish(
    "dijkstra",
    routers,
    selectedLinkIds,
    raw.treeCost,
    steps,
    {
      startNodeId: source,
      routing: {
        sourceId: source,
        distances: raw.distances,
        predecessors: raw.predecessors,
      },
    }
  );
}

function runBellmanFord(
  network: Network,
  options: RunOptions = {}
): AlgorithmResult {
  const routers = networkForLayer(network, "layer3");
  const source = resolveStartNode(
    routers,
    options.startNodeId
  );

  if (source === undefined) {
    return finish("bellmanFord", routers, [], 0, []);
  }

  const { graph, linkByEdge } = buildGraph(routers);

  const raw = executeBellmanFord(
    { graph, sourceNode: source },
    { recordSteps: options.recordSteps ?? true }
  );

  const idOf = (edge: KruskalEdge) =>
    linkByEdge.get(edge) as string;

  // Cada paso de reproducción representa una ronda completa de Bellman-Ford.
  const steps: AlgorithmStep[] = raw.rounds.map((round) => {
    const improvedRelaxations = round.relaxations.filter(
      (relaxation) => relaxation.improved
    );
    const representative =
      improvedRelaxations[0] ?? round.relaxations[0];

    return {
      stepNumber: round.round,
      linkId: representative ? idOf(representative.edge) : "",
      decision: "accepted",
      acceptedLinkIds: improvedRelaxations.map(
        (relaxation) => idOf(relaxation.edge)
      ),
      totalCost: sumOfDistances(round.distances),
      explanation: round.explanation,
    };
  });

  return finish(
    "bellmanFord",
    routers,
    raw.shortestPathEdges.map(idOf),
    raw.treeCost,
    steps,
    {
      startNodeId: source,
      routing: {
        sourceId: source,
        distances: raw.distances,
        predecessors: raw.predecessors,
      },
      bellmanFordRounds: raw.rounds,
    }
  );
}

/* =========================================================
   REGISTRO DE ALGORITMOS
========================================================= */

export const ALGORITHMS: Record<
  AlgorithmId,
  AlgorithmDefinition
> = {
  prim: {
    id: "prim",
    name: "Prim",
    description:
      "Crece el árbol desde un switch inicial, eligiendo siempre el enlace más barato que sale del árbol.",
    complexity: "O(E log V)",
    layer: "layer2",
    needsStartNode: true,
    startNodeLabel: "Switch inicial",
    run: runPrim,

    prepareBenchmark: (network, options = {}) => {
      const startNode = resolveStartNode(
        network,
        options.startNodeId
      );

      const { graph } = buildGraph(network);

      return () => {
        if (startNode === undefined) {
          return {
            totalCost: 0,
            selectedLinks: 0,
          };
        }

        const r = executePrim({
          graph,
          startNode,
        });

        return {
          totalCost: r.totalCost,
          selectedLinks: r.mstEdges.length,
        };
      };
    },
  },

  kruskal: {
    id: "kruskal",
    name: "Kruskal",
    description:
      "Ordena los enlaces por costo y acepta solo los que no forman ciclos (usa Union-Find).",
    complexity: "O(E log E)",
    layer: "layer2",
    needsStartNode: false,
    startNodeLabel: "",
    run: runKruskal,

    prepareBenchmark: (network) => {
      const { graph } = buildGraph(network);

      return () => {
        const r = executeKruskal(
          { graph },
          { recordSteps: false }
        );

        return {
          totalCost: r.totalCost,
          selectedLinks: r.mstEdges.length,
        };
      };
    },
  },

  dijkstra: {
    id: "dijkstra",
    name: "Dijkstra",
    description:
      "Calcula la ruta más corta desde un router de origen hasta todos los demás (como hace OSPF con el estado de enlace).",
    complexity: "O((V + E) log V)",
    layer: "layer3",
    needsStartNode: true,
    startNodeLabel: "Router de origen",
    run: runDijkstra,

    prepareBenchmark: (network, options = {}) => {
      const routers = networkForLayer(network, "layer3");
      const source = resolveStartNode(
        routers,
        options.startNodeId
      );

      const { graph } = buildGraph(routers);

      return () => {
        if (source === undefined) {
          return {
            totalCost: 0,
            selectedLinks: 0,
          };
        }

        const r = executeDijkstra(
          { graph, sourceNode: source },
          { recordSteps: false }
        );

        return {
          totalCost: r.treeCost,
          selectedLinks: r.shortestPathEdges.length,
          distanceSum: sumOfDistances(r.distances),
        };
      };
    },
  },

  bellmanFord: {
    id: "bellmanFord",
    name: "Bellman-Ford",
    description:
      "Mejora las distancias por rondas, revisando todos los enlaces hasta que nada cambia (como el vector de distancias de RIP).",
    complexity: "O(V · E)",
    layer: "layer3",
    needsStartNode: true,
    startNodeLabel: "Router de origen",
    run: runBellmanFord,

    prepareBenchmark: (network, options = {}) => {
      const routers = networkForLayer(network, "layer3");
      const source = resolveStartNode(
        routers,
        options.startNodeId
      );

      const { graph } = buildGraph(routers);

      return () => {
        if (source === undefined) {
          return {
            totalCost: 0,
            selectedLinks: 0,
          };
        }

        const r = executeBellmanFord(
          { graph, sourceNode: source },
          { recordSteps: false }
        );

        return {
          totalCost: r.treeCost,
          selectedLinks: r.shortestPathEdges.length,
          distanceSum: sumOfDistances(r.distances),
        };
      };
    },
  },
};

export const ALGORITHM_LIST: AlgorithmDefinition[] = [
  ALGORITHMS.prim,
  ALGORITHMS.kruskal,
  ALGORITHMS.dijkstra,
  ALGORITHMS.bellmanFord,
];

export function getAlgorithmsForMode(
  mode: AnalysisMode
): AlgorithmDefinition[] {
  return ALGORITHM_LIST.filter(
    (a) => a.layer === mode
  );
}

export function runAlgorithm(
  id: AlgorithmId,
  network: Network,
  options?: RunOptions
): AlgorithmResult {
  return ALGORITHMS[id].run(network, options);
}
