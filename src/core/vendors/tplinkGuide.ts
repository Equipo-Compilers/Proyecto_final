import { PROJECT_DOC } from './ieee';
import type { VendorProfile } from './types';

export type GuideTopic = 'stp' | 'staticRoute';

export interface GuideStep {
  text: string;
  path?: string;
  confidence: 'reference' | 'pending';
}

export interface TplinkGuide {
  title: string;
  notice: string;
  steps: GuideStep[];
  notApplicable: boolean;
}

export const TPLINK_NOTICE = 'Ruta aproximada, varía por modelo y firmware.';

export interface GuideParams {
  priority?: number;
  route?: { network: string; mask: string; nextHop: string };
}

export function tplinkGuide(profile: VendorProfile, topic: GuideTopic, params: GuideParams = {}): TplinkGuide {
  const base = { notice: TPLINK_NOTICE };
  if (profile.vendor !== 'tplink') {
    return { ...base, title: 'Sin guía TP-Link', steps: [], notApplicable: true };
  }

  if (topic === 'stp') {
    if (profile.kind !== 'switch' || profile.stp.protocols.value.length === 0) {
      return { ...base, title: 'STP no aplica a este equipo', steps: [], notApplicable: true };
    }
    const modes = profile.stp.protocols.value.map((p) => p.toUpperCase()).join(' / ');
    return {
      ...base,
      title: `Spanning Tree en ${profile.model}`,
      notApplicable: false,
      steps: [
        { text: 'Entra a la interfaz web del switch.', confidence: 'reference' },
        { text: 'Abre el menú de Spanning Tree.', path: 'L2 Features → Spanning Tree', confidence: 'reference' },
        { text: `Activa STP globalmente y elige el modo (el perfil soporta: ${modes}).`, confidence: 'pending' },
        {
          text:
            params.priority !== undefined
              ? `Fija la prioridad de bridge en ${params.priority} (valor calculado por la simulación).`
              : 'Fija la prioridad de bridge.',
          confidence: 'pending',
        },
        { text: 'Si quieres forzar un costo, edítalo en la configuración de cada puerto.', confidence: 'pending' },
      ],
    };
  }

  const r = params.route;
  const detail = r ? ` (${r.network} máscara ${r.mask} vía ${r.nextHop})` : '';
  if (profile.routing.protocols.value.length === 0) {
    return { ...base, title: 'Sin ruteo en este equipo', steps: [], notApplicable: true };
  }
  const isHomeRouter = profile.family === 'Archer';
  return {
    ...base,
    title: `Ruta estática en ${profile.model}`,
    notApplicable: false,
    steps: [
      { text: 'Entra a la interfaz web del equipo.', confidence: 'reference' },
      isHomeRouter
        ? { text: `Abre el menú de rutas.`, path: 'Advanced → Network → Advanced Routing', confidence: 'reference' }
        : {
            text: 'Abre el menú de rutas estáticas. La ruta exacta de este modelo está por verificar en su manual.',
            confidence: 'pending',
          },
      { text: `Agrega la ruta estática${detail}.`, confidence: 'pending' },
    ],
  };
}

export { PROJECT_DOC as TPLINK_GUIDE_SOURCE };
