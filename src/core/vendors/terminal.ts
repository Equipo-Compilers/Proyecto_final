// src/core/vendors/terminal.ts
// F6-8 · Mini-terminal: pocos comandos, con formato Cisco. NO es una consola
// completa. La salida se calcula con datos que entrega la simulación.
import type { VendorProfile } from './types';

export type PortRole = 'root' | 'designated' | 'alternate' | 'backup';
export type PortState = 'forwarding' | 'blocking' | 'learning' | 'listening';

export interface StpPortView {
  interfaceName: string;
  /** Número de puerto para la columna Prio.Nbr (128.N). */
  portNumber: number;
  role: PortRole;
  state: PortState;
  cost: number;
  portPriority?: number;
}

export interface BridgeId {
  /** Prioridad base (sin sumar el VLAN). */
  priority: number;
  /** Formato "0001.0001.0001" o cualquier texto; se muestra tal cual. */
  mac: string;
}

export interface StpView {
  vlan: number;
  protocol: 'stp' | 'rstp' | 'mstp' | 'pvst' | 'rpvst';
  rootBridge: BridgeId;
  bridge: BridgeId;
  /** Costo acumulado hacia la raíz (0 si este switch es la raíz). */
  rootCost: number;
  ports: StpPortView[];
}

export interface RouteEntry {
  code: 'C' | 'S' | 'R' | 'O' | 'D';
  prefix: string;
  maskBits: number;
  nextHop?: string;
  interfaceName: string;
  /** Distancia administrativa y métrica, para el campo [AD/métrica]. */
  ad?: number;
  metric?: number;
}

export interface TerminalContext {
  profile: VendorProfile;
  stp?: StpView;
  routes?: RouteEntry[];
  /** Texto de `generateCiscoConfig`, para `show running-config`. */
  runningConfig?: string;
}

export interface TerminalResult {
  ok: boolean;
  output: string;
}

const ROLE_ABBR: Record<PortRole, string> = { root: 'Root', designated: 'Desg', alternate: 'Altn', backup: 'Back' };
const STATE_ABBR: Record<PortState, string> = { forwarding: 'FWD', blocking: 'BLK', learning: 'LRN', listening: 'LIS' };
const PROTOCOL_LABEL: Record<StpView['protocol'], string> = {
  stp: 'ieee', pvst: 'ieee', rstp: 'rstp', rpvst: 'rstp', mstp: 'mstp',
};

/** GigabitEthernet0/1 → Gi0/1 */
export function shortInterfaceName(name: string): string {
  return name
    .replace('TenGigabitEthernet', 'Te')
    .replace('GigabitEthernet', 'Gi')
    .replace('FastEthernet', 'Fa');
}

const pad = (s: string | number, n: number): string => String(s).padEnd(n);

function bridgeLines(label: string, b: BridgeId, vlan: number, protocol: StpView['protocol']): string[] {
  const extended = protocol === 'pvst' || protocol === 'rpvst';
  const shown = extended ? b.priority + vlan : b.priority;
  const suffix = extended ? `  (priority ${b.priority} sys-id-ext ${vlan})` : '';
  return [`  ${label} Priority    ${shown}${suffix}`, `             Address     ${b.mac}`];
}

export function showSpanningTree(stp: StpView): string {
  const isRoot = stp.rootCost === 0 && stp.rootBridge.mac === stp.bridge.mac;
  const rootPort = stp.ports.find((p) => p.role === 'root');
  const timers = '             Hello Time   2 sec  Max Age 20 sec  Forward Delay 15 sec';
  const lines: string[] = [
    `VLAN${String(stp.vlan).padStart(4, '0')}`,
    `  Spanning tree enabled protocol ${PROTOCOL_LABEL[stp.protocol]}`,
    ...bridgeLines('Root ID   ', stp.rootBridge, stp.vlan, stp.protocol),
  ];
  if (isRoot) {
    lines.push('             This bridge is the root');
  } else {
    lines.push(`             Cost        ${stp.rootCost}`);
    if (rootPort) lines.push(`             Port        ${rootPort.portNumber} (${rootPort.interfaceName})`);
  }
  lines.push(timers, '');
  lines.push(...bridgeLines('Bridge ID ', stp.bridge, stp.vlan, stp.protocol));
  lines.push(timers, '             Aging Time  300 sec', '');
  lines.push('Interface           Role Sts Cost      Prio.Nbr Type');
  lines.push('------------------- ---- --- --------- -------- --------------------------------');
  for (const p of stp.ports) {
    lines.push(
      `${pad(shortInterfaceName(p.interfaceName), 19)} ${pad(ROLE_ABBR[p.role], 4)} ${pad(STATE_ABBR[p.state], 3)} ` +
        `${pad(p.cost, 9)} ${pad(`${p.portPriority ?? 128}.${p.portNumber}`, 8)} P2p`,
    );
  }
  return lines.join('\n');
}

export function showIpRoute(routes: RouteEntry[]): string {
  const lines = [
    'Codes: C - connected, S - static, R - RIP, O - OSPF, D - EIGRP',
    '',
    'Gateway of last resort is not set',
    '',
  ];
  const sorted = [...routes].sort((a, b) => a.prefix.localeCompare(b.prefix, undefined, { numeric: true }));
  for (const r of sorted) {
    const net = `${r.prefix}/${r.maskBits}`;
    if (r.code === 'C') {
      lines.push(`C        ${net} is directly connected, ${r.interfaceName}`);
    } else {
      const metric = r.ad !== undefined && r.metric !== undefined ? ` [${r.ad}/${r.metric}]` : '';
      lines.push(`${r.code}        ${net}${metric} via ${r.nextHop ?? '?'}, ${r.interfaceName}`);
    }
  }
  return lines.join('\n');
}

const COMMANDS: { words: string[]; run: (c: TerminalContext) => TerminalResult }[] = [
  {
    words: ['show', 'spanning-tree'],
    run: (c) =>
      c.stp
        ? { ok: true, output: showSpanningTree(c.stp) }
        : { ok: true, output: 'No spanning tree instance exists.' },
  },
  {
    words: ['show', 'ip', 'route'],
    run: (c) =>
      c.profile.kind === 'switch' && c.profile.routing.protocols.value.length === 0
        ? { ok: true, output: '% IP routing no disponible en este modelo (simulación).' }
        : { ok: true, output: showIpRoute(c.routes ?? []) },
  },
  {
    words: ['show', 'running-config'],
    run: (c) =>
      c.runningConfig
        ? { ok: true, output: c.runningConfig }
        : { ok: true, output: '% Configuración no disponible.' },
  },
];

const HELP = ['Comandos disponibles:', ...COMMANDS.map((c) => `  ${c.words.join(' ')}`), '  help'].join('\n');

/** Un token coincide con una palabra si es prefijo de ella (mín. 2 letras): "sh span" → "show spanning-tree". */
const matches = (token: string, word: string): boolean => token.length >= 2 && word.startsWith(token);

export function runCommand(input: string, ctx: TerminalContext): TerminalResult {
  const tokens = input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ok: true, output: '' };
  if (tokens[0] === 'help' || tokens[0] === '?') return { ok: true, output: HELP };

  if (ctx.profile.vendor !== 'cisco') {
    return {
      ok: false,
      output: `El formato de salida de ${ctx.profile.vendor === 'tplink' ? 'TP-Link' : 'este perfil'} aún no está verificado. Usa la guía de configuración.`,
    };
  }

  for (const cmd of COMMANDS) {
    if (tokens.length === cmd.words.length && tokens.every((t, i) => matches(t, cmd.words[i]))) return cmd.run(ctx);
  }
  const incomplete = COMMANDS.some(
    (cmd) => tokens.length < cmd.words.length && tokens.every((t, i) => matches(t, cmd.words[i])),
  );
  return {
    ok: false,
    output: incomplete ? '% Incomplete command.' : "% Invalid input detected at '^' marker.",
  };
}
