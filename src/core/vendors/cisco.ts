import { CISCO_ADMIN_DISTANCE, PROJECT_DOC } from './ieee';
import type { VendorProfile } from './types';

const DS_2960X =
  'https://www.cisco.com/c/en/us/products/collateral/switches/catalyst-2960-x-series-switches/datasheet_c78-728232.html';
const DS_ISR4000 =
  'https://www.cisco.com/c/en/us/products/collateral/routers/4000-series-integrated-services-routers-isr/data_sheet-c78-732542.html';
const ISR_COMPARE =
  'https://cisco.com/c/en_in/products/routers/4000-series-integrated-services-routers-isr/models-comparison.html';

const CISCO_STP_DEFAULTS = {
  defaultPriority: {
    value: 32768,
    status: 'reference' as const,
    source: PROJECT_DOC,
    note: 'Múltiplos de 4096. Confirmar en la guía de configuración STP de la versión de IOS.',
  },
  costMethod: {
    value: 'short' as const,
    status: 'reference' as const,
    source: PROJECT_DOC,
    note: 'Cisco usa método corto por defecto; "spanning-tree pathcost method long" lo cambia.',
  },
};

const CISCO_ADMIN_DISTANCE_FIELD = {
  value: CISCO_ADMIN_DISTANCE,
  status: 'reference' as const,
  source: PROJECT_DOC,
};

const CISCO_OSPF_REF = {
  value: 100,
  status: 'reference' as const,
  source: PROJECT_DOC,
  note: 'Ancho de banda de referencia por defecto: 100 Mbps (100M y 1G dan costo 1).',
};

export const CISCO_PROFILES: VendorProfile[] = [
  {
    id: 'cisco-catalyst-2960x-24ts-l',
    vendor: 'cisco',
    model: 'Catalyst 2960X-24TS-L',
    family: 'Catalyst 2960-X',
    kind: 'switch',
    stp: {
      protocols: {
        value: ['stp', 'rstp', 'mstp', 'pvst', 'rpvst'],
        status: 'verified',
        source: DS_2960X,
        note: 'RSTP, MSTP y PVRST+ aparecen en la hoja de datos; PVST+ lo vi en una ficha de terceros, confirmar.',
      },
      ...CISCO_STP_DEFAULTS,
    },
    routing: {
      protocols: {
        value: [],
        status: 'pending',
        source: DS_2960X,
        note: 'Switch de capa 2 (LAN Base). Confirmar si ofrece rutas estáticas limitadas.',
      },
      adminDistance: CISCO_ADMIN_DISTANCE_FIELD,
      ospfReferenceMbps: CISCO_OSPF_REF,
    },
    ports: {
      value: [
        { count: 24, speedMbps: 1000, medium: 'rj45' },
        { count: 4, speedMbps: 1000, medium: 'sfp' },
      ],
      status: 'verified',
      source: DS_2960X,
      note: '24 x 10/100/1000 + 4 SFP de 1G (tabla de configuraciones de la hoja de datos).',
    },
    configDialect: 'cisco-ios',
  },
  {
    id: 'cisco-catalyst-2960xr-24ts-i',
    vendor: 'cisco',
    model: 'Catalyst 2960XR-24TS-I',
    family: 'Catalyst 2960-XR',
    kind: 'switch',
    stp: {
      protocols: {
        value: ['stp', 'rstp', 'mstp', 'pvst', 'rpvst'],
        status: 'verified',
        source: DS_2960X,
        note: 'La hoja de datos de la serie 2960-X/XR lista RSTP, MSTP y PVRST+.',
      },
      ...CISCO_STP_DEFAULTS,
    },
    routing: {
      protocols: {
        value: ['static'],
        status: 'pending',
        source: DS_2960X,
        note: 'IP Lite agrega funciones de capa 3 (la hoja menciona HSRP). Valor mínimo conservador; confirmar protocolos exactos.',
      },
      adminDistance: CISCO_ADMIN_DISTANCE_FIELD,
      ospfReferenceMbps: CISCO_OSPF_REF,
    },
    ports: {
      value: [
        { count: 24, speedMbps: 1000, medium: 'rj45' },
        { count: 4, speedMbps: 1000, medium: 'sfp' },
      ],
      status: 'verified',
      source: DS_2960X,
    },
    configDialect: 'cisco-ios',
  },
  {
    id: 'cisco-isr-4321',
    vendor: 'cisco',
    model: 'ISR 4321',
    family: 'ISR 4000',
    kind: 'router',
    stp: {
      protocols: {
        value: [],
        status: 'reference',
        source: PROJECT_DOC,
        note: 'Un router no participa en STP; solo lo hacen los switches (CONTEXTO §2.4).',
      },
      ...CISCO_STP_DEFAULTS,
    },
    routing: {
      protocols: {
        value: ['static', 'rip', 'ospf', 'eigrp', 'bgp'],
        status: 'verified',
        source: ISR_COMPARE,
        note: 'También aparece en fichas de distribuidor del 4321. IS-IS existe pero el simulador no lo modela.',
      },
      adminDistance: CISCO_ADMIN_DISTANCE_FIELD,
      ospfReferenceMbps: CISCO_OSPF_REF,
    },
    ports: {
      value: [{ count: 2, speedMbps: 1000, medium: 'rj45' }],
      status: 'verified',
      source: DS_ISR4000,
      note: '2 puertos GE integrados; uno puede funcionar como SFP (combo). Cifra exacta del 4321 tomada de ficha de distribuidor: contrastar con la hoja oficial.',
    },
    configDialect: 'cisco-ios',
  },
];
