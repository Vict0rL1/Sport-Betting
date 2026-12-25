// La evaluación de confianza de un partido, tal como la sirve el servidor (server/src/trust).

import type { Explicacion } from './explicacion';

export interface ItemDato {
  estado: 'ok' | 'aviso' | 'desconocido';
  texto: string;
  /** La misma frase como código (propuesta 3 del 30-nov); ausente en servidores de antes. */
  explicacion?: Explicacion;
  max: number;
  puntos: number;
}

export interface EvaluacionConfianza {
  sport: string;
  matchKey: string;
  outcomes: string[];
  probs: number[];
  calidadDatos: { puntuacion: number; items: ItemDato[]; explicacion: string; explicacionCodigo?: Explicacion };
  incertidumbre: {
    ruidoRatingPp: number;
    sesgoCalibracionPp: number | null;
    nTramo: number | null;
    totalPp: number;
    rango: { bajo: number; alto: number };
    significado: string;
    significadoExplicacion?: Explicacion;
  };
  estabilidad: {
    nivel: 'ALTA' | 'MEDIA' | 'BAJA';
    base: number;
    escenarios: { texto: string; p: number; explicacion?: Explicacion }[];
    p10: number;
    p90: number;
    anchoPp: number;
    supuestos: string[];
    supuestosExplicados?: Explicacion[];
    criterio: string;
    criterioExplicacion?: Explicacion;
  };
  desacuerdo: { nivel: 'BAJO' | 'MEDIO' | 'ALTO' | 'SIN COMPONENTES'; rangoPp: number; componentes: { nombre: string; p: number; nombreExplicacion?: Explicacion }[]; criterio: string; criterioExplicacion?: Explicacion };
  sensibilidad: { base: number; contribuciones: { etiqueta: string; explicacion?: Explicacion | null; pp: number }[]; final: number; metodo: string; exacta: boolean };
  /** Qué pasaría si: factores con su rango plausible y la pendiente de la curva (simulación, no predicción publicada). */
  queSi?: { pendiente: number; exacta: boolean; factores: { clave: string; etiqueta: string; puntos: number; rango: [number, number]; porQue: string; explicacion?: Explicacion | null; porQueExplicacion?: Explicacion | null }[]; etiqueta: string };
  mercado: {
    etiqueta: string;
    etiquetaExplicacion?: Explicacion;
    calidad: 'ALTA' | 'MEDIA' | 'BAJA' | 'SIN DATOS';
    dispersion: 'BAJA' | 'MEDIA' | 'ALTA' | null;
    casas: number;
    lineas: { seleccion: string; mejor: number; mejorCasa: string; mediana: number; peor: number; casas: number; dispersionPp: number }[];
    ultimaActualizacionMin: number | null;
    observaciones24h: number;
    horasAlInicio: number | null;
    motivos: string[];
    motivosExplicados?: Explicacion[];
  };
  ood: { grave: boolean; texto: string; explicacion?: Explicacion }[];
  regimen: { etiqueta: string; nota: string | null; etiquetaExplicacion?: Explicacion; notaExplicacion?: Explicacion | null };
  confianza: { nivel: 'ALTA' | 'MEDIA' | 'BAJA'; porQue: { ok: boolean; texto: string; explicacion?: Explicacion | null }[]; criterio: string; criterioExplicacion?: Explicacion };
  decision: {
    decision: 'BET' | 'NO BET' | 'SIN MERCADO';
    seleccion: { indice: number; nombre: string; p: number; cuota: number; edge: number } | null;
    razones: string[];
    /** Las mismas razones como códigos (propuesta 3 del 30-nov); ausentes en servidores de antes. */
    razonesExplicadas?: (Explicacion | null)[];
    factorStake: number;
    recortes: { texto: string; factor: number; explicacion?: Explicacion }[];
    contrafactual: string[];
    contrafactualExplicado?: (Explicacion | null)[];
    desaparece: number | null;
  };
  /** El banco de papel no apuesta en este deporte: su modelo es peor que el cierre. */
  sinBanco?: boolean;
  deriva: string;
  derivaExplicacion?: Explicacion;
  nota: string;
  notaExplicacion?: Explicacion;
}

export interface PrePartidoRef {
  sport: string;
  matchKey: string;
}

export interface Horizonte {
  etiqueta: string;
  marca: string;
  fila: { probs: number[]; captured_at: string; outcomes: string[] } | null;
  minutosAntesDeLaMarca: number | null;
  /** El estado que decidió el servidor con su reloj (G1b). Falta en respuestas guardadas de antes. */
  estado?: 'ok' | 'pendiente' | 'sin_observacion';
}

/**
 * Qué decir de un horizonte sin fila: si su hora aún no ha llegado, está PENDIENTE (no es que
 * falte una observación: todavía no podía haberla). Con fila, nada (se enseña la probabilidad).
 */
export function etiquetaHorizonte(h: Horizonte, ahora: Date = new Date()): 'fiarse.pendiente' | 'fiarse.sinObservacion' | null {
  if (h.fila) return null;
  // El servidor decide con el mismo reloj con que buscó la fila; el del navegador, solo si no lo dice.
  if (h.estado === 'pendiente') return 'fiarse.pendiente';
  if (h.estado === 'sin_observacion') return 'fiarse.sinObservacion';
  const marca = Date.parse(h.marca);
  return Number.isFinite(marca) && marca > ahora.getTime() ? 'fiarse.pendiente' : 'fiarse.sinObservacion';
}

export interface PrePartido {
  instantaneas: number;
  /** Los resultados de la última instantánea (G1b); falta en respuestas guardadas de antes. */
  outcomes?: string[];
  horizontes: Horizonte[];
  cambios: { desde: string; hasta: string; deltaPp: number[]; causas: string[]; atribucion: string }[];
  final: { probs: number[]; frozen_at: string; source: string } | null;
  /** Cada instantánea con su papel (rediseño de noviembre); falta en respuestas de antes. */
  historial?: { id: number; captured_at: string; outcomes: string[]; probs: number[]; model_version: string | null; papel: 'original' | 'revision' | 'evaluada' }[];
  /** Las entradas que usó el modelo en la última instantánea; valor null = no se sabía. */
  entradas?: { clave?: string; etiqueta: string; valor: string | number | boolean | null; explicacion?: Explicacion | null }[];
  entradasDe?: string | null;
}

/**
 * El resultado cuya probabilidad se sigue por horizontes. De las instantáneas, no del primer
 * horizonte con fila: con los horizontes aún pendientes (G1) no hay ninguno, y el panel decía
 * «Probabilidad de , tal como…».
 */
export function nombreDelPrePartido(d: PrePartido): string {
  return d.outcomes?.[0] ?? d.horizontes.find((h) => h.fila)?.fila?.outcomes[0] ?? '';
}

/**
 * Qué decir cuando no hay deriva que dibujar (menos de dos horizontes con fila). Con varias
 * instantáneas no es que haya una sola: es que aún no caen en dos horizontes distintos (G1b).
 */
export function avisoSinDeriva(d: PrePartido): 'partido.sinInstantaneas' | 'partido.unaInstantanea' | 'partido.sinDosHorizontes' {
  return !d.instantaneas ? 'partido.sinInstantaneas' : d.instantaneas === 1 ? 'partido.unaInstantanea' : 'partido.sinDosHorizontes';
}
