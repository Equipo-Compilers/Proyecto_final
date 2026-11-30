// src/core/vendors/validation.ts
// Validación y limpieza de los campos de la fase 6 que viajan en el JSON:
// vendor, model, stpPriority, macAddress (dispositivo) y speedMbps (enlace).
// Úsalo dentro de parseNetworkObject y de validateNetwork.
import { isValidBridgePriority } from './effects';
import { getProfileById, listVendors } from './registry';
import type { VendorId } from './types';

export const ALLOWED_SPEEDS_MBPS = [10, 100, 1000, 2500, 5000, 10000, 25000, 40000, 100000] as const;

/** aa:bb:cc:dd:ee:ff · aa-bb-cc-dd-ee-ff · aabb.ccdd.eeff */
const MAC_RE = /^(?:[0-9a-f]{2}([:-]))(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}$|^(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}$/i;
export const isValidMac = (v: unknown): v is string => typeof v === 'string' && MAC_RE.test(v);

/** Devuelve la MAC en el formato del simulador (AA:BB:CC:DD:EE:FF) o null si no es válida. */
export function normalizeMac(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!isValidMac(s) && !/^[0-9a-f]{12}$/i.test(s)) return null;
  return s.replace(/[:.\-]/g, '').toUpperCase().match(/.{2}/g)!.join(':');
}

export interface DeviceVendorFields {
  vendor?: VendorId;
  model?: string;
  stpPriority?: number;
  macAddress?: string;
}

export interface Sanitized<T> {
  fields: T;
  /** Mensajes en español de lo que se descartó. Vacío si todo era válido. */
  problems: string[];
}

/**
 * Lee los campos de perfil de un dispositivo crudo (JSON importado).
 * Lo inválido se OMITE y se reporta; nunca se copia a ciegas.
 */
export function sanitizeDeviceVendorFields(raw: unknown, label = 'dispositivo'): Sanitized<DeviceVendorFields> {
  const fields: DeviceVendorFields = {};
  const problems: string[] = [];
  if (typeof raw !== 'object' || raw === null) return { fields, problems };
  const r = raw as Record<string, unknown>;

  if (r.vendor !== undefined) {
    if (typeof r.vendor === 'string' && (listVendors() as string[]).includes(r.vendor)) {
      fields.vendor = r.vendor as VendorId;
    } else problems.push(`${label}: marca desconocida (${String(r.vendor)}).`);
  }

  if (r.model !== undefined) {
    const profile = typeof r.model === 'string' ? getProfileById(r.model) : undefined;
    if (!profile) problems.push(`${label}: modelo desconocido (${String(r.model)}).`);
    else if (fields.vendor && profile.vendor !== fields.vendor) {
      problems.push(`${label}: el modelo ${profile.id} no pertenece a la marca ${fields.vendor}.`);
    } else {
      fields.model = profile.id;
      fields.vendor ??= profile.vendor;
    }
  }

  if (r.stpPriority !== undefined) {
    if (typeof r.stpPriority === 'number' && isValidBridgePriority(r.stpPriority)) fields.stpPriority = r.stpPriority;
    else problems.push(`${label}: prioridad STP inválida (${String(r.stpPriority)}); debe ser múltiplo de 4096 entre 0 y 61440.`);
  }

  if (r.macAddress !== undefined) {
    const mac = normalizeMac(r.macAddress);
    if (mac !== null) fields.macAddress = mac;
    else problems.push(`${label}: dirección MAC inválida (${String(r.macAddress)}).`);
  }

  return { fields, problems };
}

/** Lee `speedMbps` de un enlace crudo. Solo velocidades Ethernet estándar. */
export function sanitizeLinkSpeed(raw: unknown, label = 'enlace'): Sanitized<{ speedMbps?: number }> {
  const out: { speedMbps?: number } = {};
  const problems: string[] = [];
  if (typeof raw !== 'object' || raw === null) return { fields: out, problems };
  const v = (raw as Record<string, unknown>).speedMbps;
  if (v === undefined) return { fields: out, problems };
  if (typeof v === 'number' && (ALLOWED_SPEEDS_MBPS as readonly number[]).includes(v)) out.speedMbps = v;
  else problems.push(`${label}: velocidad inválida (${String(v)}); usa ${ALLOWED_SPEEDS_MBPS.join(', ')} Mbps.`);
  return { fields: out, problems };
}

/**
 * Para validateNetwork: revisa un dispositivo YA cargado y devuelve problemas.
 * Misma lógica que la sanitización, pero sin modificar nada.
 */
export function validateDeviceVendorFields(device: unknown, label = 'dispositivo'): string[] {
  return sanitizeDeviceVendorFields(device, label).problems;
}
export function validateLinkSpeed(link: unknown, label = 'enlace'): string[] {
  return sanitizeLinkSpeed(link, label).problems;
}
