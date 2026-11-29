import { IEEE_SOURCE, PROJECT_DOC } from './ieee';
import type { VendorProfile } from './types';

const TL_SG3428 = 'https://www.tp-link.com/en/products/details/TL-SG3428.html';
const TL_SG3428_DS =
  'https://static.tp-link.com/upload/product-overview/2025/202505/20250512/SDN%20Gigabit%20Managed%20Switch.pdf';
const PENDING_SRC = 'PENDIENTE: revisar hoja de datos / manual del modelo exacto';

const PENDING_STP_DEFAULTS = {
  defaultPriority: {
    value: 32768,
    status: 'pending' as const,
    source: `${PENDING_SRC}. Respaldo: ${IEEE_SOURCE}`,
  },
  costMethod: {
    value: 'long' as const,
    status: 'pending' as const,
    source: `${PENDING_SRC}. Respaldo: IEEE 802.1D-2004`,
    note: 'No confirmado qué método de costo usa el firmware por defecto.',
  },
};

const NO_AD = {
  value: {},
  status: 'pending' as const,
  source: PENDING_SRC,
  note: 'Sin distancias administrativas verificadas; la simulación usará las de referencia.',
};

export const TPLINK_PROFILES: VendorProfile[] = [
  {
    id: 'tplink-jetstream-tl-sg3428',
    vendor: 'tplink',
    model: 'JetStream TL-SG3428',
    family: 'JetStream',
    kind: 'switch',
    stp: {
      protocols: {
        value: ['stp', 'rstp', 'mstp'],
        status: 'verified',
        source: TL_SG3428_DS,
        note: '802.1d STP, 802.1w RSTP y 802.1s MSTP, más protecciones (BPDU, Root, Loop).',
      },
      ...PENDING_STP_DEFAULTS,
    },
    routing: {
      protocols: {
        value: ['static'],
        status: 'verified',
        source: TL_SG3428,
        note: 'Solo enrutamiento estático (48 rutas, 16 interfaces); la ficha no lista RIP ni OSPF.',
      },
      adminDistance: NO_AD,
      ospfReferenceMbps: {
        value: 100,
        status: 'pending',
        source: PROJECT_DOC,
        note: 'No aplica: sin OSPF. Valor de respaldo.',
      },
    },
    ports: {
      value: [
        { count: 24, speedMbps: 1000, medium: 'rj45' },
        { count: 4, speedMbps: 1000, medium: 'sfp' },
      ],
      status: 'verified',
      source: TL_SG3428,
      note: '24 puertos RJ45 Gigabit + 4 ranuras SFP Gigabit.',
    },
    configDialect: 'tplink-web',
  },
  {
    id: 'tplink-omada-router-generic',
    vendor: 'tplink',
    model: 'Router Omada (modelo por verificar)',
    family: 'Omada',
    kind: 'router',
    stp: {
      protocols: { value: [], status: 'reference', source: PROJECT_DOC },
      ...PENDING_STP_DEFAULTS,
    },
    routing: {
      protocols: { value: ['static'], status: 'pending', source: PENDING_SRC },
      adminDistance: NO_AD,
      ospfReferenceMbps: { value: 100, status: 'pending', source: PENDING_SRC },
    },
    ports: {
      value: [{ count: 5, speedMbps: 1000, medium: 'rj45' }],
      status: 'pending',
      source: PENDING_SRC,
      note: 'Placeholder. Reemplazar al elegir el modelo exacto (p. ej. ER605).',
    },
    configDialect: 'tplink-web',
  },
  {
    id: 'tplink-archer-generic',
    vendor: 'tplink',
    model: 'Router Archer (modelo por verificar)',
    family: 'Archer',
    kind: 'router',
    stp: {
      protocols: { value: [], status: 'reference', source: PROJECT_DOC },
      ...PENDING_STP_DEFAULTS,
    },
    routing: {
      protocols: {
        value: ['static'],
        status: 'pending',
        source: `${PROJECT_DOC}; ${PENDING_SRC}`,
        note: 'Rutas estáticas en Advanced → Network → Advanced Routing (aproximado, varía por modelo y firmware).',
      },
      adminDistance: NO_AD,
      ospfReferenceMbps: { value: 100, status: 'pending', source: PENDING_SRC },
    },
    ports: {
      value: [{ count: 5, speedMbps: 1000, medium: 'rj45' }],
      status: 'pending',
      source: PENDING_SRC,
      note: 'Placeholder. Reemplazar al elegir el modelo exacto.',
    },
    configDialect: 'tplink-web',
  },
];
