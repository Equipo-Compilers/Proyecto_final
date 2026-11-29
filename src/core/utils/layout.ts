import type { Device, Network } from "../model/network";

export interface LayoutOptions {
  columnSpacing?: number;
  rowSpacing?: number;
  maxPerRow?: number;
  originX?: number;
  originY?: number;
}

export const LAYOUT_DEFAULTS = {
  columnSpacing: 150,
  rowSpacing: 150,
  maxPerRow: 12,
  originX: 100,
  originY: 80,
} as const;

const SWEEPS = 4;

interface Block {
  rows: string[][];
  width: number;
}

export function layoutNetwork(network: Network, options: LayoutOptions = {}): Network {
  const { columnSpacing, rowSpacing, maxPerRow, originX, originY } = { ...LAYOUT_DEFAULTS, ...options };
  const perRow = Math.max(1, Math.floor(maxPerRow));

  const order = new Map<string, number>(network.devices.map((d, i) => [d.id, i]));
  const byId = new Map<string, Device>(network.devices.map((d) => [d.id, d]));

  const neighbors = new Map<string, string[]>(network.devices.map((d) => [d.id, []]));
  for (const link of network.links) {
    if (link.source === link.target || !order.has(link.source) || !order.has(link.target)) continue;
    neighbors.get(link.source)!.push(link.target);
    neighbors.get(link.target)!.push(link.source);
  }
  for (const list of neighbors.values()) {
    list.sort((a, b) => order.get(a)! - order.get(b)!);
  }

  const seen = new Set<string>();
  const components: string[][] = [];
  for (const device of network.devices) {
    if (seen.has(device.id)) continue;
    const members: string[] = [];
    const queue = [device.id];
    seen.add(device.id);
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head];
      members.push(id);
      for (const next of neighbors.get(id)!) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    components.push(members);
  }

  const blocks: Block[] = components.map((members) => {
    let roots = members.filter((id) => byId.get(id)!.kind === "router");
    if (roots.length === 0) {
      let best = members[0];
      for (const id of members) {
        if (neighbors.get(id)!.length > neighbors.get(best)!.length) best = id;
      }
      roots = [best];
    }

    const depth = new Map<string, number>(roots.map((id) => [id, 0]));
    const discovery: string[] = [...roots];
    for (let head = 0; head < discovery.length; head++) {
      const id = discovery[head];
      for (const next of neighbors.get(id)!) {
        if (!depth.has(next)) {
          depth.set(next, depth.get(id)! + 1);
          discovery.push(next);
        }
      }
    }

    const layers: string[][] = [];
    for (const id of discovery) {
      const d = depth.get(id)!;
      (layers[d] ??= []).push(id);
    }

    const rank = new Map<string, number>();
    const refresh = (layer: string[]) => layer.forEach((id, i) => rank.set(id, (i + 0.5) / layer.length));
    layers.forEach(refresh);

    const sortByNeighbors = (layerIndex: number, otherIndex: number) => {
      const layer = layers[layerIndex];
      const key = new Map<string, number>();
      for (const id of layer) {
        const near = neighbors.get(id)!.filter((n) => depth.get(n) === otherIndex);
        key.set(
          id,
          near.length === 0 ? rank.get(id)! : near.reduce((sum, n) => sum + rank.get(n)!, 0) / near.length
        );
      }
      layer.sort((a, b) => key.get(a)! - key.get(b)! || order.get(a)! - order.get(b)!);
      refresh(layer);
    };

    for (let sweep = 0; sweep < SWEEPS; sweep++) {
      for (let d = 1; d < layers.length; d++) sortByNeighbors(d, d - 1);
      for (let d = layers.length - 2; d >= 0; d--) sortByNeighbors(d, d + 1);
    }

    const rows: string[][] = [];
    for (const layer of layers) {
      for (let start = 0; start < layer.length; start += perRow) rows.push(layer.slice(start, start + perRow));
    }
    return { rows, width: Math.max(...rows.map((r) => r.length)) };
  });

  const positions = new Map<string, { x: number; y: number }>();
  let cursorX = originX;
  for (const block of blocks) {
    const fullWidth = (block.width - 1) * columnSpacing;
    block.rows.forEach((row, r) => {
      const offset = (fullWidth - (row.length - 1) * columnSpacing) / 2;
      row.forEach((id, i) => {
        positions.set(id, {
          x: Math.round(cursorX + offset + i * columnSpacing),
          y: Math.round(originY + r * rowSpacing),
        });
      });
    });
    cursorX += fullWidth + columnSpacing * 1.5;
  }

  return {
    ...network,
    devices: network.devices.map((d) => ({ ...d, position: positions.get(d.id) ?? d.position })),
  };
}
