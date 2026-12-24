// De la predicción de cada deporte a lo que necesita la capa de confianza.
//
// Todo sale de la predicción que la app ya calcula y de la fila del partido. Lo que un
// deporte no puede saber se marca DESCONOCIDO, nunca se rellena. Los rangos plausibles de
// cada factor están escritos aquí, con su motivo, porque son supuestos y hay que poder
// discutirlos.

import type { Prediction } from '../model/predict.ts';
import type { UpcomingRow } from '../types.ts';
import type { FbPrediction } from '../football/predict.ts';
import type { FbUpcomingRow } from '../football/types.ts';
import type { GamePrediction } from '../basketball/predict.ts';
import type { UpcomingGameRow } from '../basketball/types.ts';
import type { BsbPrediction } from '../baseball/predict.ts';
import type { BsbUpcomingRow } from '../baseball/types.ts';
import type { NafPrediction } from '../nfl/predict.ts';
import type { NafUpcomingRow } from '../nfl/types.ts';
import { SPREAD_WIN_LOGIT } from '../nfl/predict.ts';
import type { NhlPrediction } from '../nhl/predict.ts';
import type { NhlUpcomingRow } from '../nhl/repo.ts';
import type { UfcPrediction } from '../ufc/predict.ts';
import type { UfcUpcomingRow } from '../ufc/repo.ts';
import { OFFSEASON_GAP_DAYS } from '../basketball/predict.ts';
import { getPlayerInfo } from '../repo.ts';
import { deTenis, deFutbol, deBaloncesto, deBeisbol, deNfl, deNhl, deUfc } from '../prematch/adapters.ts';
import { archivoCaducado } from './archivo.ts';
import { ultimoResultadoDe } from '../monitoring/vencidas.ts';
import { ok, aviso, desconocido, graduado, cuotasRecientes, archivoAlDia } from './dataQuality.ts';
import type { EventoConfianza, Factor, ItemDato, Ood } from './types.ts';
import { dec, explica, frases, int, sinTexto, txt, type ExplicacionConTexto } from '../explicaciones/index.ts';

// Cada frase, del catálogo con su código (propuesta 3 del 30-nov): la misma en español, en tu idioma en la web.
const conTexto = (e: ExplicacionConTexto) => ({ texto: e.texto, explicacion: sinTexto(e) });
const conNombre = (e: ExplicacionConTexto) => ({ nombre: e.texto, nombreExplicacion: sinTexto(e) });
const conEtiqueta = (e: ExplicacionConTexto) => ({ etiqueta: e.texto, etiquetaExplicacion: sinTexto(e) });
const conNota = (e: ExplicacionConTexto) => ({ nota: e.texto, notaExplicacion: sinTexto(e) });
import { EXPLICACIONES, type CodigoExplicacion, type Explicacion } from '../explicaciones/index.ts';

const ELO = Math.LN10 / 400;
const logit = (p: number) => Math.log(Math.max(p, 1e-9) / Math.max(1 - p, 1e-9));

/** Rango por clave de factor: el supuesto y su motivo. */
/** El rango plausible de un factor y el código de su porqué (catálogo de explicaciones). */
type Rango = { rango: [number, number]; motivo: CodigoExplicacion };

const RANGOS: Record<string, Rango> = {
  rating: { rango: [1, 1], motivo: 'queSi.porQue.rating' },
  elo: { rango: [1, 1], motivo: 'queSi.porQue.rating' },
  home: { rango: [0.75, 1.25], motivo: 'queSi.porQue.home' },
  form: { rango: [0.5, 1.5], motivo: 'queSi.porQue.form' },
  h2h: { rango: [0, 1.5], motivo: 'queSi.porQue.h2h' },
  layoff: { rango: [0.5, 1.5], motivo: 'queSi.porQue.layoff' },
  rest: { rango: [0.5, 1.5], motivo: 'queSi.porQue.rest' },
  offseason: { rango: [0.75, 1.25], motivo: 'queSi.porQue.offseason' },
};

function factores(fs: { key: string; label: string; points: number; explicacion?: Explicacion }[], extra: Record<string, Rango> = {}): Factor[] {
  return fs.map((f) => {
    const r: Rango = extra[f.key] ?? RANGOS[f.key] ?? { rango: [0.5, 1.5], motivo: 'queSi.porQue.sinMedir' };
    // La etiqueta y su porqué, con sus códigos (fase C): la web los escribe en su idioma.
    return { clave: f.key, etiqueta: f.label, puntos: f.points, rango: r.rango, porQue: EXPLICACIONES[r.motivo], explicacion: f.explicacion ?? null, porQueExplicacion: { codigo: r.motivo, params: {} } };
  });
}

/** Pendiente exacta en modelos logísticos: logit(p) / Σ factores (los factores SON el argumento). */
function pendienteExacta(p0: number, fs: Factor[], defecto: number): number {
  const suma = fs.reduce((a, f) => a + f.puntos, 0);
  return Math.abs(suma) >= 5 ? logit(p0) / suma : defecto;
}

function sigmaDesdeMargen(margenPp: number, probs: number[], pendiente: number): number | null {
  const top = Math.max(...probs);
  const d = pendiente * top * (1 - top);
  return d > 0 ? margenPp / 100 / d : null;
}

const sinOdds = (id: string) => id.replace(/^odds-/, '');

// ---------------------------------------------------------------------------
// TENIS
// ---------------------------------------------------------------------------
export function confianzaTenis(row: UpcomingRow, p: Prediction, now = new Date()): EventoConfianza | null {
  const snap = deTenis(row, p);
  if (!snap) return null;
  const fs = factores(p.reasoning.factors.map((f) => ({ key: f.key, label: f.label, points: f.pointsForP1, explicacion: f.explicacion })));
  const pend = pendienteExacta(p.model.prob1, fs, ELO);
  const escala = pend / ELO;
  const curva = (a: number, b: number) => 1 / (1 + 10 ** (((b - a) * escala) / 400));
  const componentes = [{ ...conNombre(explica('confianza.componente.eloGeneral')), probs: [curva(p.ratings.p1.overall, p.ratings.p2.overall), 0] }];
  if (p.ratings.p1.surface != null && p.ratings.p2.surface != null) {
    componentes.push({ ...conNombre(explica('confianza.componente.eloSuperficie', { superficie: txt(p.surface.toLowerCase()) })), probs: [curva(p.ratings.p1.surface, p.ratings.p2.surface), 0] });
  }
  componentes.push({ ...conNombre(explica('confianza.componente.completo')), probs: [p.model.prob1, 0] });
  for (const c of componentes) c.probs[1] = 1 - c.probs[0];

  const em = p.reliability.effectiveMatches;
  const minM = Math.min(em.p1, em.p2);
  const datos: ItemDato[] = [
    ['Hard', 'Clay', 'Grass'].includes(p.surface) ? ok(explica('confianza.dato.superficie', { superficie: txt(p.surface) }), 10) : aviso(explica('confianza.dato.superficieSin', { superficie: p.surface ? txt(p.surface) : frases([explica('confianza.desconocida')], 'coma') }), 10),
    graduado(minM, 10, 25, 25, (v) => explica('confianza.dato.partidosEfectivos', { n: int(v) })),
  ];
  const dias = Math.max(p.fitness.p1.daysSinceLastMatch ?? 0, p.fitness.p2.daysSinceLastMatch ?? 0);
  datos.push(dias <= 60 ? ok(explica('confianza.dato.recientes', { dias: txt(String(dias)) }), 15) : aviso(explica('confianza.dato.sinJugar', { dias: txt(String(dias)) }), 15));
  datos.push(p.h2h.total > 0 ? ok(explica('confianza.dato.h2h', { n: txt(String(p.h2h.total)) }), 5) : aviso(explica('confianza.dato.sinH2h'), 5, 5));
  const r1 = row.p1_id != null ? getPlayerInfo(row.tour, row.p1_id)?.ranking : null;
  const r2 = row.p2_id != null ? getPlayerInfo(row.tour, row.p2_id)?.ranking : null;
  if (r1 && r2) {
    const viejo = [r1.date, r2.date].map((d) => (now.getTime() - Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))) / 86_400_000);
    datos.push(Math.max(...viejo) <= 21 ? ok(explica('confianza.dato.ranking'), 5) : aviso(explica('confianza.dato.rankingViejo', { dias: int(Math.max(...viejo)) }), 5));
  } else datos.push(aviso(explica('confianza.dato.sinRanking'), 5));
  const retiros = p.fitness.p1.retirements + p.fitness.p2.retirements;
  datos.push(retiros > 0 ? aviso(explica('confianza.dato.retiradas', { n: int(retiros) }), 5) : ok(explica('confianza.dato.sinRetiradas'), 5));
  datos.push(desconocido(explica('confianza.dato.lesionesTenis')));
  datos.push(cuotasRecientes(row.updated_at, row.source === 'fixture', now));
  datos.push(archivoAlDia(ultimoResultadoDe('tennis', row.tour), now));

  const ood: Ood[] = [];
  const caducado = archivoCaducado('tennis', row.tour, now);
  if (caducado) ood.push(caducado);
  for (const [nombre, n] of [[row.p1_name, em.p1], [row.p2_name, em.p2]] as const) {
    if (n < 10) ood.push({ grave: true, ...conTexto(explica('confianza.ood.pocosEfectivos', { nombre: txt(nombre), n: int(n) })) });
    else if (n < 20) ood.push({ grave: false, ...conTexto(explica('confianza.ood.pocos', { nombre: txt(nombre), n: int(n) })) });
  }
  if (dias > 180) ood.push({ grave: true, ...conTexto(explica('confianza.ood.vuelve', { meses: int(dias / 30) })) });
  const mes = Number(row.commence_time.slice(5, 7));
  return {
    sport: 'tennis', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: pend, pendienteExacta: true,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, pend),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    componentes, datos, ood,
    regimen: mes === 1 ? { ...conEtiqueta(explica('confianza.regimen.inicio')), ...conNota(explica('confianza.regimen.notaEnero')) } : { ...conEtiqueta(explica('confianza.regimen.temporada')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: row.id, providerSelections: [row.p1_name, row.p2_name], demo: row.source === 'fixture',
  };
}

// ---------------------------------------------------------------------------
// FÚTBOL
// ---------------------------------------------------------------------------
export function confianzaFutbol(row: FbUpcomingRow, p: FbPrediction, now = new Date()): EventoConfianza | null {
  const snap = deFutbol(row, p);
  if (!snap) return null;
  const lineupsPublicadas = p.news.lineup.home != null && p.news.lineup.away != null;
  const fs = factores(p.reasoning.factors.map((f) => ({ key: f.key, label: f.label, points: f.pointsForHome, explicacion: f.explicacion })), {
    squad: lineupsPublicadas
      ? { rango: [0.75, 1.25], motivo: 'queSi.porQue.bajasConfirmadas' }
      : { rango: [0, 1.5], motivo: 'queSi.porQue.bajasNoticias' },
  });
  const homePts = p.reasoning.factors.find((f) => f.key === 'home')?.pointsForHome ?? 0;
  const e = 1 / (1 + 10 ** (-(p.teams.home.elo + homePts - p.teams.away.elo) / 400));
  const d = p.model.draw;
  const componentes = [
    { ...conNombre(explica('confianza.componente.eloEmpate')), probs: [(1 - d) * e, d, (1 - d) * (1 - e)] },
    { ...conNombre(explica('confianza.componente.dixonColes')), probs: [p.model.home, p.model.draw, p.model.away] },
    { ...conNombre(explica('confianza.componente.publicadaCalibrada')), probs: [p.final.home, p.final.draw, p.final.away] },
  ];
  const minM = Math.min(p.teams.home.matchesInDb, p.teams.away.matchesInDb);
  const horas = (Date.parse(row.commence_time) - now.getTime()) / 3_600_000;
  const datos: ItemDato[] = [
    graduado(minM, 15, 38, 25, (v) => explica('confianza.dato.partidosArchivo', { n: txt(String(v)) })),
    lineupsPublicadas
      ? ok(explica('confianza.dato.alineaciones'), 20)
      : horas > 1.5
        ? aviso(explica('confianza.dato.alineacionesPronto'), 20, 10)
        : aviso(explica('confianza.dato.alineacionesTarde'), 20),
    p.teams.home.seededFrom || p.teams.away.seededFrom ? aviso(explica('confianza.dato.ascendido'), 10, 5) : ok(explica('confianza.dato.sinAscendido'), 10),
    ok(p.neutral ? explica('confianza.dato.campoNeutralProveedor') : explica('confianza.dato.campoCasaProveedor', { equipo: txt(row.home_name) }), 5),
    p.news.applied.home.length + p.news.applied.away.length + p.news.watching.home.length + p.news.watching.away.length > 0
      ? ok(explica('confianza.dato.noticias'), 5)
      : aviso(explica('confianza.dato.sinNoticias'), 5, 2.5),
    cuotasRecientes(row.updated_at, row.source === 'fixture', now),
    archivoAlDia(ultimoResultadoDe('football', row.league), now),
  ];
  const ood: Ood[] = [];
  const caducado = archivoCaducado('football', row.league, now);
  if (caducado) ood.push(caducado);
  for (const s of [p.teams.home, p.teams.away]) {
    if (!s.seededFrom && s.matchesInDb < 8) ood.push({ grave: true, ...conTexto(explica('confianza.ood.pocosLiga', { equipo: txt(s.name), n: txt(String(s.matchesInDb)) })) });
    if (s.seededFrom) ood.push({ grave: false, ...conTexto(explica('confianza.ood.subido', { equipo: txt(s.name), origen: txt(s.seededFrom) })) });
  }
  const mes = Number(row.commence_time.slice(5, 7));
  return {
    sport: 'football', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: ELO, pendienteExacta: false,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, ELO),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    componentes, datos, ood,
    regimen: mes === 8 ? { ...conEtiqueta(explica('confianza.regimen.inicio')), ...conNota(explica('confianza.regimen.notaAgosto')) } : { ...conEtiqueta(explica('confianza.regimen.temporada')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: row.id, providerSelections: [row.home_name, 'Draw', row.away_name], demo: row.source === 'fixture',
  };
}

// ---------------------------------------------------------------------------
// NBA (y demás ligas de baloncesto)
// ---------------------------------------------------------------------------
export function confianzaBaloncesto(row: UpcomingGameRow, p: GamePrediction, now = new Date()): EventoConfianza | null {
  const snap = deBaloncesto(row, p);
  if (!snap) return null;
  const fs = factores(p.reasoning.factors.map((f) => ({ key: f.key, label: f.label, points: f.pointsForHome, explicacion: f.explicacion })));
  const pend = pendienteExacta(p.model.probHome, fs, ELO);
  const minG = Math.min(p.teams.home.gamesInDb, p.teams.away.gamesInDb);
  // El modelo no lleva la cuenta de partidos de la temporada; sí sabe cuánto lleva cada
  // equipo sin jugar. Un parón mayor que OFFSEASON_GAP_DAYS es un verano: el mismo umbral
  // con el que el modelo aplica la regresión de pretemporada.
  const paron = Math.max(p.teams.home.daysRest ?? 0, p.teams.away.daysRest ?? 0);
  const trasVerano = paron > OFFSEASON_GAP_DAYS;
  const datos: ItemDato[] = [
    graduado(minG, 20, 82, 25, (v) => explica('confianza.dato.partidosArchivo', { n: txt(String(v)) })),
    p.teams.home.daysRest != null && p.teams.away.daysRest != null
      ? ok(explica('confianza.dato.descanso', { a: txt(String(p.teams.home.daysRest)), b: txt(String(p.teams.away.daysRest)) }), 15)
      : aviso(explica('confianza.dato.sinDescanso'), 15),
    trasVerano ? aviso(explica('confianza.dato.paron', { dias: txt(String(paron)) }), 10, 5) : ok(explica('confianza.dato.enMarcha'), 10),
    desconocido(explica('confianza.dato.lesionesNba')),
    desconocido(explica('confianza.dato.sinAlineacion')),
    desconocido(explica('confianza.dato.sinTraspasos')),
    cuotasRecientes(row.updated_at, row.source === 'fixture', now),
    archivoAlDia(ultimoResultadoDe('basketball', row.league), now),
  ];
  const ood: Ood[] = [];
  const caducado = archivoCaducado('basketball', row.league, now);
  if (caducado) ood.push(caducado);
  if (minG < 20) ood.push({ grave: true, ...conTexto(explica('confianza.ood.pocosArchivo', { n: txt(String(minG)) })) });
  if (trasVerano) ood.push({ grave: false, ...conTexto(explica('confianza.ood.primerPartido')) });
  const mes = Number(row.commence_time.slice(5, 7));
  return {
    sport: 'basketball', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: pend, pendienteExacta: true,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, pend),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    // Los mismos dos componentes que el backtest da al ensemble en sombra: el modelo y
    // el modelo sin el ajuste por descanso (quitado en el logit con la pendiente exacta).
    componentes: [
      { ...conNombre(explica('confianza.componente.completoCrudo')), probs: [p.model.probHome, 1 - p.model.probHome] },
      { ...conNombre(explica('confianza.componente.sinDescanso')), probs: (() => {
        const q = 1 / (1 + Math.exp(-(logit(p.model.probHome) - pend * (p.teams.home.restAdjustment - p.teams.away.restAdjustment))));
        return [q, 1 - q];
      })() },
    ], datos, ood,
    regimen:
      trasVerano
        ? { ...conEtiqueta(explica('confianza.regimen.inicio')), ...conNota(explica('confianza.regimen.notaParon', { dias: txt(String(paron)) })) }
        : mes >= 4 && mes <= 6 && Number(row.commence_time.slice(8, 10)) >= (mes === 4 ? 15 : 1)
          ? { ...conEtiqueta(explica('confianza.regimen.playoffsFecha')), ...conNota(explica('confianza.regimen.notaPlayoffs')) }
          : { ...conEtiqueta(explica('confianza.regimen.regular')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: row.id, providerSelections: [row.home_name, row.away_name], demo: row.source === 'fixture',
  };
}

// ---------------------------------------------------------------------------
// MLB
// ---------------------------------------------------------------------------
export function confianzaBeisbol(row: BsbUpcomingRow, p: BsbPrediction, now = new Date()): EventoConfianza | null {
  const snap = deBeisbol(row, p);
  if (!snap) return null;
  const ambos = !!p.teams.home.starter.name && !!p.teams.away.starter.name;
  const fs = factores(p.reasoning.factors.map((f) => ({ key: f.key, label: f.label, points: f.pointsForHome, explicacion: f.explicacion })), {
    pitching: ambos
      ? { rango: [0.7, 1.3], motivo: 'queSi.porQue.abridores' }
      : { rango: [0, 1.3], motivo: 'queSi.porQue.abridorSinAnunciar' },
  });
  const pitch = fs.find((f) => f.clave === 'pitching')?.puntos ?? 0;
  const sinAbridores = 1 / (1 + Math.exp(-(logit(p.model.home) - ELO * pitch)));
  const minStarts = Math.min(p.teams.home.starter.starts, p.teams.away.starter.starts);
  const datos: ItemDato[] = [
    ambos ? ok(explica('confianza.dato.abridores'), 25) : aviso(explica('confianza.dato.sinAbridor'), 25),
    ambos ? graduado(minStarts, 3, 10, 10, (v) => explica('confianza.dato.aperturas', { n: txt(String(v)) })) : aviso(explica('confianza.dato.sinHistorialAbridor'), 10),
    p.park ? ok(explica('confianza.dato.estadio', { estadio: txt(p.park.name), factor: dec(p.park.factor, 2) }), 10) : aviso(explica('confianza.dato.sinEstadio'), 10),
    graduado(Math.min(p.teams.home.gamesInDb, p.teams.away.gamesInDb), 60, 162, 15, (v) => explica('confianza.dato.partidosEquipo', { n: txt(String(v)) })),
    desconocido(explica('confianza.dato.sinClima')),
    desconocido(explica('confianza.dato.sinBullpen')),
    desconocido(explica('confianza.dato.sinAlineacion')),
    cuotasRecientes(row.updated_at, row.source === 'fixture', now),
    archivoAlDia(ultimoResultadoDe('baseball', row.league), now),
  ];
  const ood: Ood[] = [];
  const caducado = archivoCaducado('baseball', row.league, now);
  if (caducado) ood.push(caducado);
  for (const s of [p.teams.home.starter, p.teams.away.starter]) {
    if (s.name && s.starts === 0) ood.push({ grave: true, ...conTexto(explica('confianza.ood.abridorNuevo', { abridor: txt(s.name) })) });
    else if (s.name && s.starts < 3) ood.push({ grave: false, ...conTexto(explica('confianza.ood.pocasAperturas', { abridor: txt(s.name), n: txt(String(s.starts)) })) });
  }
  const mes = Number(row.commence_time.slice(5, 7));
  return {
    sport: 'baseball', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: ELO, pendienteExacta: false,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, ELO),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    componentes: pitch
      ? [
          { ...conNombre(explica('confianza.componente.sinAbridores')), probs: [sinAbridores, 1 - sinAbridores] },
          { ...conNombre(explica('confianza.componente.conAbridores')), probs: [p.model.home, p.model.away] },
        ]
      : [],
    datos, ood,
    regimen: mes >= 10 ? { ...conEtiqueta(explica('confianza.regimen.postemporada')), nota: null } : mes <= 4 ? { ...conEtiqueta(explica('confianza.regimen.inicio')), ...conNota(explica('confianza.regimen.notaMarzoAbril')) } : { ...conEtiqueta(explica('confianza.regimen.regular')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: row.id, providerSelections: [row.home_name, row.away_name], demo: row.source === 'fixture',
  };
}

// ---------------------------------------------------------------------------
// NFL
// ---------------------------------------------------------------------------
export function confianzaNfl(row: NafUpcomingRow, p: NafPrediction, now = new Date()): EventoConfianza | null {
  const snap = deNfl(row, p);
  if (!snap) return null;
  const qb = [p.quarterbacks.home, p.quarterbacks.away];
  const fs = factores(p.reasoning.factors.map((f) => ({ key: f.key, label: f.label, points: f.pointsForHome, explicacion: f.explicacion })), {
    qb: { rango: [0, 1.25], motivo: 'queSi.porQue.qb' },
  });
  const pend = SPREAD_WIN_LOGIT.b; // logit por punto de margen (la curva margen→victoria de la app)
  const qbPts = fs.find((f) => f.clave === 'qb')?.puntos ?? 0;
  const crudaHome = p.model.home / (p.model.home + p.model.away);
  const sinQb = 1 / (1 + Math.exp(-(logit(crudaHome) - pend * qbPts)));
  const cubierto = ['dome', 'closed'].includes(String(p.conditions?.roof ?? '').toLowerCase());
  const datos: ItemDato[] = [
    qb.every((q) => q?.name) ? aviso(explica('confianza.dato.qbSupuestos', { qbs: txt(qb.map((q) => q?.name).join(' vs ')) }), 25, 12.5) : aviso(explica('confianza.dato.sinQb'), 25),
    p.conditions?.roof ? ok(explica('confianza.dato.techo', { techo: txt(p.conditions.roof) }), 5) : aviso(explica('confianza.dato.sinTecho'), 5),
    cubierto ? ok(explica('confianza.dato.cubierto'), 10) : desconocido(explica('confianza.dato.sinClima')),
    desconocido(explica('confianza.dato.sinLesiones')),
    ok(row.neutral ? explica('confianza.dato.campoNeutral') : explica('confianza.dato.campoCasa', { equipo: txt(row.home_name) }), 5),
    graduado(Math.min(p.teams.home.gamesInDb, p.teams.away.gamesInDb), 17, 50, 15, (v) => explica('confianza.dato.partidosEquipo', { n: txt(String(v)) })),
    cuotasRecientes(row.updated_at, row.source === 'fixture', now),
    archivoAlDia(ultimoResultadoDe('nfl', row.league), now),
  ];
  const ood: Ood[] = [];
  const caducado = archivoCaducado('nfl', row.league, now);
  if (caducado) ood.push(caducado);
  for (const q of qb) if (q?.name && q.starts < 3) ood.push({ grave: q.starts === 0, ...conTexto(explica('confianza.ood.qb', { qb: txt(q.name), n: txt(String(q.starts)) })) });
  if (p.reasoning.factors.some((f) => f.key === 'offseason')) ood.push({ grave: false, ...conTexto(explica('confianza.ood.pretemporada')) });
  const semana = row.week ?? 0;
  return {
    sport: 'nfl', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: pend, pendienteExacta: false,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, pend),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    componentes: [
      { ...conNombre(explica('confianza.componente.sinQb')), probs: [sinQb, 1 - sinQb] },
      { ...conNombre(explica('confianza.componente.margenCrudo')), probs: [crudaHome, 1 - crudaHome] },
      { ...conNombre(explica('confianza.componente.publicadaMezcla')), probs: [p.final.home, p.final.away] },
    ],
    datos, ood,
    regimen: semana >= 19 ? { ...conEtiqueta(explica('confianza.regimen.playoffs')), nota: null } : semana > 0 && semana <= 4 ? { ...conEtiqueta(explica('confianza.regimen.primeras4')), nota: null } : { ...conEtiqueta(explica('confianza.regimen.regular')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: sinOdds(row.id), providerSelections: [row.home_name, row.away_name], demo: row.source === 'fixture',
  };
}

// ---------------------------------------------------------------------------
// NHL
// ---------------------------------------------------------------------------
export function confianzaNhl(row: NhlUpcomingRow, p: NhlPrediction, now = new Date()): EventoConfianza | null {
  const snap = deNhl(row, p);
  if (!snap) return null;
  const fs = factores(p.reasoning.factors.map((f) => ({ key: f.key, label: f.label, points: f.pointsForHome, explicacion: f.explicacion })));
  // El moneyline ES la logística del Elo (predict busca los goles para reproducirla): pendiente exacta.
  const pend = pendienteExacta(p.model.home, fs, ELO);
  const sinCampo = 1 / (1 + 10 ** (-(p.teams.home.elo - p.teams.away.elo) / 400));
  const datos: ItemDato[] = [
    desconocido(explica('confianza.dato.sinPortero')),
    desconocido(explica('confianza.dato.sinBajas')),
    desconocido(explica('confianza.dato.sinB2b')),
    graduado(Math.min(p.teams.home.gamesInDb, p.teams.away.gamesInDb), 40, 164, 25, (v) => explica('confianza.dato.partidosEquipo', { n: txt(String(v)) })),
    ok(explica('confianza.dato.campoCasa', { equipo: txt(row.home_name) }), 5),
    cuotasRecientes(row.updated_at, false, now),
    archivoAlDia(ultimoResultadoDe('nhl', 'nhl'), now),
  ];
  const ood: Ood[] = [];
  const caducado = archivoCaducado('nhl', 'nhl', now);
  if (caducado) ood.push(caducado);
  for (const t of [p.teams.home, p.teams.away]) {
    if (t.gamesInDb < 40) ood.push({ grave: t.gamesInDb < 10, ...conTexto(explica('confianza.ood.pocosArchivoEquipo', { equipo: txt(t.name), n: txt(String(t.gamesInDb)) })) });
    if (t.lastDate && (now.getTime() - Date.parse(t.lastDate)) / 86_400_000 > 100) ood.push({ grave: false, ...conTexto(explica('confianza.ood.trasVerano', { equipo: txt(t.name) })) });
  }
  const mes = Number(row.commence_time.slice(5, 7));
  return {
    sport: 'nhl', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: pend, pendienteExacta: true,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, pend),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    componentes: [
      { ...conNombre(explica('confianza.componente.sinCampo')), probs: [sinCampo, 1 - sinCampo] },
      { ...conNombre(explica('confianza.componente.eloCampo')), probs: [p.model.home, p.model.away] },
    ],
    datos, ood,
    regimen: mes >= 4 && mes <= 6 ? { ...conEtiqueta(explica('confianza.regimen.finalFecha')), nota: null } : mes === 10 ? { ...conEtiqueta(explica('confianza.regimen.inicio')), ...conNota(explica('confianza.regimen.notaOctubre')) } : { ...conEtiqueta(explica('confianza.regimen.regular')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: sinOdds(row.id), providerSelections: [row.home_name, row.away_name], demo: false,
  };
}

/**
 * La UFC. Los factores son lo que cada rasgo aporta al logit de la logística publicada, pasado a
 * puntos de Elo (÷ ln10/400) para que la pendiente sea la de un Elo y exacta: la suma de los aportes
 * ES el logit de la probabilidad.
 */
const RANGOS_UFC: Record<string, Rango> = {
  record: { rango: [0.5, 1.5], motivo: 'queSi.porQue.record' },
  edad: { rango: [0.75, 1.25], motivo: 'queSi.porQue.edad' },
  alcance: { rango: [0.5, 1.5], motivo: 'queSi.porQue.alcance' },
  experiencia: { rango: [0.5, 1.5], motivo: 'queSi.porQue.experiencia' },
};

export function confianzaUfc(row: UfcUpcomingRow, p: UfcPrediction, now = new Date()): EventoConfianza | null {
  const snap = deUfc(row, p);
  if (!snap) return null;
  const fs = factores(
    p.factors.map((f) => ({ key: f.key, label: f.label, points: f.logit / ELO, explicacion: f.explicacion })),
    RANGOS_UFC,
  );
  const pend = pendienteExacta(p.model.home, fs, ELO);
  const soloElo = 1 / (1 + 10 ** (-(p.fighters.home.elo - p.fighters.away.elo) / 400));
  const A = p.fighters.home;
  const B = p.fighters.away;
  const datos: ItemDato[] = [
    desconocido(explica('confianza.dato.sinFueraUfc')),
    desconocido(explica('confianza.dato.sinPeso')),
    graduado(Math.min(A.fightsInDb, B.fightsInDb), 3, 8, 25, (v) => explica('confianza.dato.peleas', { n: txt(String(v)) })),
    p.rasgos.edad !== 0 ? ok(explica('confianza.dato.nacimiento'), 5) : aviso(explica('confianza.dato.sinNacimiento'), 5),
    A.reachCm != null && B.reachCm != null ? ok(explica('confianza.dato.alcance'), 5) : aviso(explica('confianza.dato.sinAlcance'), 5),
    cuotasRecientes(row.updated_at, false, now),
    archivoAlDia(ultimoResultadoDe('ufc', 'ufc'), now),
  ];
  const ood: Ood[] = [];
  const caducado = archivoCaducado('ufc', 'ufc', now);
  if (caducado) ood.push(caducado);
  for (const f of [A, B]) {
    if (f.fightsInDb < 3) ood.push({ grave: f.fightsInDb === 0, ...conTexto(f.fightsInDb === 0 ? explica('confianza.ood.debutaUfc', { luchador: txt(f.name) }) : explica('confianza.ood.pocasPeleas', { luchador: txt(f.name), n: txt(String(f.fightsInDb)) })) });
    if (f.lastDate && (now.getTime() - Date.parse(f.lastDate)) / 86_400_000 > 540) ood.push({ grave: false, ...conTexto(explica('confianza.ood.parado', { luchador: txt(f.name) })) });
  }
  return {
    sport: 'ufc', matchKey: snap.matchKey, eventId: row.id, commence: row.commence_time,
    outcomes: snap.outcomes, probs: snap.probs, factores: fs, pendiente: pend, pendienteExacta: true,
    sigmaHueco: sigmaDesdeMargen(p.reliability.marginPp, snap.probs, pend),
    fiabilidad: { nivel: p.reliability.level, margenPp: p.reliability.marginPp, motivos: p.reliability.reasons },
    componentes: [
      { ...conNombre(explica('confianza.componente.soloElo')), probs: [soloElo, 1 - soloElo] },
      { ...conNombre(explica('confianza.componente.ufcCompleto')), probs: [p.model.home, p.model.away] },
    ],
    datos, ood,
    regimen: { ...conEtiqueta(explica('confianza.regimen.sinTemporadas')), nota: null },
    odds: snap.odds, oddsAt: row.updated_at ?? null, books: row.books,
    providerEventId: sinOdds(row.id), providerSelections: [row.home_name, row.away_name], demo: false,
  };
}
