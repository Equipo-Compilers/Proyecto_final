import { describe, expect, it } from "vitest";

import { runAlgorithm } from "../core/algorithms/registry";
import {
  advanceStpClock,
  computeStpTopology,
  getStpPortCost,
  normalizeBridgePriority,
  normalizeMacAddress,
} from "../core/algorithms/stp";
import { createEmptyNetwork } from "../core/model/network";
import { addDevice, addLink } from "../core/model/networkOps";

describe("Protocolo STP (IEEE 802.1D) - Issues #48 a #53", () => {
  it("#48 - Normaliza prioridad de bridge en múltiplos de 4096 y formato MAC", () => {
    expect(normalizeBridgePriority(undefined)).toBe(32768);
    expect(normalizeBridgePriority(4000)).toBe(4096);
    expect(normalizeBridgePriority(8192)).toBe(8192);
    expect(normalizeBridgePriority(-500)).toBe(0);
    expect(normalizeBridgePriority(99999)).toBe(61440);

    expect(normalizeMacAddress("aa-bb-cc-dd-ee-ff")).toBe("AA:BB:CC:DD:EE:FF");
    expect(normalizeMacAddress(undefined, 10)).toBe("00:1A:2B:00:00:0A");
  });

  it("#49 - Elige Root Bridge por menor prioridad y desempata por menor MAC", () => {
    const tieSim = computeStpTopology(
      [
        { id: "sw1", label: "SW1", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:30" },
        { id: "sw2", label: "SW2", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:10" },
        { id: "sw3", label: "SW3", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:20" },
      ],
      [
        { id: "l1", source: "sw1", target: "sw2", bandwidthMbps: 1000 },
        { id: "l2", source: "sw2", target: "sw3", bandwidthMbps: 1000 },
      ]
    );
    expect(tieSim.rootSwitchId).toBe("sw2");
    expect(tieSim.switches.sw2.isRoot).toBe(true);

    const prioSim = computeStpTopology(
      [
        { id: "sw1", label: "SW1", bridgePriority: 4096, macAddress: "FF:FF:FF:FF:FF:FF" },
        { id: "sw2", label: "SW2", bridgePriority: 32768, macAddress: "00:00:00:00:00:01" },
      ],
      [{ id: "l1", source: "sw1", target: "sw2", bandwidthMbps: 1000 }]
    );
    expect(prioSim.rootSwitchId).toBe("sw1");
  });

  it("#51 - Calcula costos IEEE 802.1D según la velocidad del enlace", () => {
    expect(getStpPortCost(10)).toBe(100);
    expect(getStpPortCost(100)).toBe(19);
    expect(getStpPortCost(1000)).toBe(4);
    expect(getStpPortCost(10000)).toBe(2);
    expect(getStpPortCost(1000, 7)).toBe(7);
  });

  it("#50 - Asigna roles ROOT, DESIGNATED y BLOCKED para romper bucles en triángulo", () => {
    const sim = computeStpTopology(
      [
        { id: "sw1", label: "SW1", bridgePriority: 4096, macAddress: "00:1A:2B:00:00:01" },
        { id: "sw2", label: "SW2", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:02" },
        { id: "sw3", label: "SW3", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:03" },
      ],
      [
        { id: "e12", source: "sw1", target: "sw2", bandwidthMbps: 1000 },
        { id: "e13", source: "sw1", target: "sw3", bandwidthMbps: 1000 },
        { id: "e23", source: "sw2", target: "sw3", bandwidthMbps: 1000 },
      ]
    );

    expect(sim.portsByEdge.e12.source.role).toBe("DESIGNATED");
    expect(sim.portsByEdge.e12.target.role).toBe("ROOT");

    expect(sim.portsByEdge.e13.source.role).toBe("DESIGNATED");
    expect(sim.portsByEdge.e13.target.role).toBe("ROOT");

    expect(sim.portsByEdge.e23.source.role).toBe("DESIGNATED");
    expect(sim.portsByEdge.e23.target.role).toBe("BLOCKED");

    expect(sim.activeEdgeIds).toEqual(["e12", "e13"]);
    expect(sim.blockedEdgeIds).toEqual(["e23"]);
    expect(sim.totalActiveCost).toBe(8);
  });

  it("#52 - Simula reloj, transiciones Listening -> Learning -> Forwarding y reconvergencia", () => {
    const switches = [
      { id: "sw1", label: "SW1", bridgePriority: 4096, macAddress: "00:1A:2B:00:00:01" },
      { id: "sw2", label: "SW2", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:02" },
      { id: "sw3", label: "SW3", bridgePriority: 32768, macAddress: "00:1A:2B:00:00:03" },
    ];

    let sim = computeStpTopology(switches, [
      { id: "e12", source: "sw1", target: "sw2", bandwidthMbps: 1000 },
      { id: "e13", source: "sw1", target: "sw3", bandwidthMbps: 1000 },
      { id: "e23", source: "sw2", target: "sw3", bandwidthMbps: 1000 },
    ]);

    expect(sim.portsByEdge.e12.target.state).toBe("LISTENING");
    expect(sim.portsByEdge.e23.target.state).toBe("BLOCKING");
    expect(sim.converged).toBe(false);

    sim = advanceStpClock(sim, 15);
    expect(sim.portsByEdge.e12.target.state).toBe("LEARNING");
    expect(sim.converged).toBe(false);

    sim = advanceStpClock(sim, 15);
    expect(sim.portsByEdge.e12.target.state).toBe("FORWARDING");
    expect(sim.portsByEdge.e23.target.state).toBe("BLOCKING");
    expect(sim.converged).toBe(true);

    const reconverged = computeStpTopology(switches, [
      { id: "e12", source: "sw1", target: "sw2", bandwidthMbps: 1000, enabled: true },
      { id: "e13", source: "sw1", target: "sw3", bandwidthMbps: 1000, enabled: false },
      { id: "e23", source: "sw2", target: "sw3", bandwidthMbps: 1000, enabled: true },
    ]);

    expect(reconverged.portsByEdge.e23.source.role).toBe("DESIGNATED");
    expect(reconverged.portsByEdge.e23.target.role).toBe("ROOT");
    expect(reconverged.activeEdgeIds).toEqual(["e12", "e23"]);
  });

  it("#53 - Compara STP contra Prim y Kruskal en la misma topología", () => {
    let network = createEmptyNetwork();

    const r1 = addDevice(network, { kind: "switch" });
    network = r1.network;
    const sw1Id = r1.createdId!;

    const r2 = addDevice(network, { kind: "switch" });
    network = r2.network;
    const sw2Id = r2.createdId!;

    const r3 = addDevice(network, { kind: "switch" });
    network = r3.network;
    const sw3Id = r3.createdId!;

    network = {
      ...network,
      devices: network.devices.map((d) =>
        d.id === sw1Id
          ? { ...d, label: "SW1", stpPriority: 4096 }
          : d.id === sw2Id
          ? { ...d, label: "SW2", stpPriority: 32768 }
          : { ...d, label: "SW3", stpPriority: 32768 }
      ),
    };

    network = addLink(network, sw1Id, sw2Id, 19).network;
    network = addLink(network, sw1Id, sw3Id, 19).network;
    network = addLink(network, sw2Id, sw3Id, 2).network;

    const primRes = runAlgorithm("prim", network, { startNodeId: sw1Id });
    const kruskalRes = runAlgorithm("kruskal", network, {});

    const stpRes = computeStpTopology(
      network.devices.map((d, idx) => ({
        id: d.id,
        label: d.label,
        bridgePriority: d.stpPriority,
        macAddress: normalizeMacAddress(undefined, idx + 1),
      })),
      network.links.map((l) => ({
        id: l.id,
        source: l.source,
        target: l.target,
        customCost: l.cost,
      }))
    );

    expect(primRes.totalCost).toBe(21);
    expect(kruskalRes.totalCost).toBe(21);

    expect(stpRes.activeEdgeIds).toHaveLength(network.devices.length - 1);
    expect(stpRes.totalActiveCost).toBe(38);
    expect(stpRes.totalActiveCost).toBeGreaterThanOrEqual(kruskalRes.totalCost);
  });
});