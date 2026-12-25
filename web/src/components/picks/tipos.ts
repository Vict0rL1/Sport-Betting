import { pct as pctFormato, num, cifra } from '../../lib/formato';
// Tipos y utilidades de Destacados (partido de TopPicks.tsx en la Fase 5).
import type { SportId } from '../../lib/theme';
import type { Explicacion } from '../../lib/explicacion';

export interface Opcion {
  nombre: string;
  p: number;
  cuota: number | null;
}
export interface Pick {
  deporte: string;
  sport: SportId;
  matchKey: string;
  eventoId: string;
  liga: string | null;
  cuando: string;
  partido: string;
  casa: string;
  fuera: string;
  casaId: string | null;
  fueraId: string | null;
  opciones: Opcion[];
  favorito: string;
  probabilidad: number;
  cuota: number | null;
  cuotaJusta: number;
  ventaja: number | null;
  casas: number | null;
  fiabilidad: string | null;
  confianza: {
    nivel: 'ALTA' | 'MEDIA' | 'BAJA';
    calidadDatos: number;
    estabilidad: string;
    desacuerdo: string;
    incertidumbrePp: number;
    decision: 'BET' | 'NO BET' | 'SIN MERCADO';
    motivo: string | null;
    evaluadaEn: string;
    sinBanco?: boolean;
  } | null;
  historico: { franja: string; acierto: number; n: number } | null;
}
export interface Combinada {
  patas: number;
  independiente: number;
  conjunta: number;
  factorCorrelacion: number;
  vinculos: { a: string; b: string; rho: number; motivo: string }[];
  incompatibles: string[];
  cuotaCombinada: number | null;
  cuotaJusta: number | null;
  ventaja: number | null;
  etiqueta: string;
  /** La misma nota como código (4-dic); falta en servidores de antes. */
  etiquetaExplicacion?: Explicacion;
}
export interface Inteligencia {
  generado: string;
  ventanaHoras: number;
  eventos: number;
  steam: { eventId: string; partido: string; market: string; seleccion: string; desde: number; hasta: number; movimientoPp: number; minutos: number; casas: number }[];
  surebets: { eventId: string; partido: string; market: string; margenPct: number; margenMinimoPct: number; patas: { seleccion: string; cuota: number; casa: string; linea: number | null }[] }[];
  referencia: { eventId: string; partido: string; market: string; casa: string; selecciones: { seleccion: string; referencia: number; consenso: number; desviacionPp: number }[] }[];
  etiqueta: string;
}
export interface Respuesta {
  horizontes: number[];
  horas: number;
  generado: string;
  partidos: Pick[];
  sinPrediccion: number;
  /** Con predicción ilegible (las tres del fútbol no suman 1): no entran. */
  invalidas?: number;
  demo: number;
  /** Lo mismo deporte por deporte, para los siete (4-dic); falta en servidores de antes. */
  porDeporte?: EstadoDeporte[];
}

/** Un deporte en la ventana: cuántos entran y, si no entra ninguno, por qué. */
export interface EstadoDeporte {
  sport: SportId;
  incluidos: number;
  sinPrediccion: number;
  invalidas: number;
  demo: number;
  /** La causa que dejó la última ingesta de sus cuotas (`sin_clave`, `presupuesto`…), o null. */
  motivoCuotas: string | null;
  sinDatos: boolean;
  /** Sus partidos salen de un calendario propio (NFL, NHL); los demás, solo con las cuotas. */
  calendario: boolean;
}

export type Orden = 'confianza' | 'probabilidad' | 'ventaja' | 'hora';

export const AMBAR = 'var(--status-warning)';
export const RANGO: Record<string, number> = { ALTA: 0, MEDIA: 1, BAJA: 2 };

// Con Intl y en el idioma activo (lib/formato.ts). Aquí el porcentaje va sin decimales por defecto.
export const pct = (x: number, d = 0) => pctFormato(x, d);
export { num };
export const clave = (p: Pick) => `${p.sport}|${p.matchKey}`;
export const CLAVE_SEL = 'predictor.picks.seleccion';
export const CLAVE_HORAS = 'predictor.picks.horas';

export function leer<T>(k: string, def: T): T {
  try {
    const v = localStorage.getItem(k);
    return v == null ? def : (JSON.parse(v) as T);
  } catch {
    return def;
  }
}
export function guardar(k: string, v: unknown): void {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    // No poder recordarlo no impide usarlo ahora.
  }
}

/**
 * La selección de una pata de surebet con su línea (auditoría del 22 de octubre, hallazgo 2): en
 * un hándicap con signo («Chiefs −3,5», «Bills +3,5»), en un total el umbral («Over 2,5»); sin
 * línea, tal cual.
 */
export function seleccionConLinea(seleccion: string, linea: number | null, market: string): string {
  return linea === null ? seleccion : `${seleccion} ${lineaConSigno(linea, market)}`;
}

/** Una línea en el idioma: con signo en un hándicap («−3,5», «+3,5»), el umbral en un total («45,5»). */
export function lineaConSigno(linea: number, market: string): string {
  return `${/spreads/.test(market) && linea > 0 ? '+' : ''}${cifra(linea)}`;
}

/** El nombre de una casa a partir de su clave del proveedor, con mayúscula: «pinnacle» → «Pinnacle». */
export function nombreCasa(clave: string): string {
  return clave.charAt(0).toUpperCase() + clave.slice(1);
}
