// Los formularios de Ajustes (D11 de la revisión del 8 de octubre), sin React para probarlos.

import { importeEscrito } from './dinero.ts';
import { es, type Clave } from '../i18n/es';

/**
 * La clave del catálogo con la descripción de un interruptor (G2): `funcion.<id>`, o null si el
 * catálogo no la tiene (un interruptor nuevo en config/features.json): entonces se enseña el texto que
 * manda el servidor, que está en español, antes que nada.
 */
export function claveDeFuncion(id: string): Clave | null {
  const clave = `funcion.${id}`;
  return Object.prototype.hasOwnProperty.call(es, clave) ? (clave as Clave) : null;
}

/** Lo mismo para un trabajo programado (Ajustes → Cadencias): `trabajo.<nombre>` o null. */
export function claveDeTrabajo(nombre: string): Clave | null {
  const clave = `trabajo.${nombre}`;
  return Object.prototype.hasOwnProperty.call(es, clave) ? (clave as Clave) : null;
}

/**
 * Se guardaron ajustes (24-dic): el detalle son los que devolvió el servidor. El armazón lee los suyos
 * una sola vez, y un deporte ocultado seguía en la navegación hasta recargar.
 */
export const EVENTO_AJUSTES = 'predictor:ajustes';

/** El mismo rango que el servidor (scheduler/registry.ts → configurar). */
export const CADENCIA_MIN = 1;
export const CADENCIA_MAX = 7 * 24 * 60;

/** Tras aplicar, el borrador de ese trabajo se olvida: el campo vuelve a enseñar lo del servidor. */
export function borradorTrasAplicar(borrador: Record<string, string>, nombre: string): Record<string, string> {
  const resto = { ...borrador };
  delete resto[nombre];
  return resto;
}

export function validarCadencia(texto: string): { ok: true; minutos: number } | { ok: false } {
  const s = texto.trim();
  if (!/^\d+$/.test(s)) return { ok: false };
  const n = Number(s);
  return n >= CADENCIA_MIN && n <= CADENCIA_MAX ? { ok: true, minutos: n } : { ok: false };
}

/** null si fue bien; si no, el motivo del servidor (o el código HTTP) para enseñarlo. */
export async function errorDeRespuesta(r: Response): Promise<string | null> {
  if (r.ok) return null;
  const j = (await r.json().catch(() => null)) as { error?: unknown } | null;
  return typeof j?.error === 'string' && j.error ? j.error : `HTTP ${r.status}`;
}

/** Un importe escrito a mano (dinero.ts → importeEscrito). Vacío, negativo, ilegible o ambiguo («1.000») → null. */
export function leerImporte(texto: string): number | null {
  const n = importeEscrito(texto);
  return typeof n === 'number' && n >= 0 ? n : null;
}
