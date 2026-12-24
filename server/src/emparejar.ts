// Qué partido del archivo es el de una predicción. UN SOLO SITIO para los resolutores y las tarjetas.
//
// EL FALLO (24-dic): cada resolutor buscaba «los mismos dos equipos, unos días alrededor», también hacia
// atrás y sin mirar si el partido había empezado. El partido de hoy de una serie recibía el marcador de
// ayer, la apuesta de papel se liquidaba con él y ya no se podía corregir. Medido en el archivo: el 65 % de
// los partidos de la MLB repiten rival y campo al día siguiente; en la NBA, 156 de 5.286 en uno o dos días.
//
// Las reglas:
//   1. Un partido que no ha empezado no tiene resultado. Sin hora no se empareja.
//   2. El día exacto, en la zona en que ESE archivo guarda sus fechas. Nunca un día anterior.
//   3. Movido de día: si el proveedor de cuotas dio otra hora al MISMO evento, vale la última. Que haya otro
//      partido cerca no basta: en la NBA y la NHL, un 3 % de los partidos tiene un vecino así (revisión quant).
//   4. Si hay duda, null: la predicción sigue pendiente (y el doctor la enseña), no se le inventa resultado.
import { getDb, getMeta, setMeta } from './db.ts';
import { empezarEjecucion, terminarEjecucion } from './ingest/runs.ts';
import { empezado } from './prematch/tiempo.ts';

const DIA = 86_400_000;

/** Un instante como YYYYMMDD en una zona. */
export function diaEn(iso: string, zona: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)).replace(/-/g, '');
}
const aMs = (ymd: string): number => Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
export const masDias = (ymd: string, dias: number): string => new Date(aMs(ymd) + dias * DIA).toISOString().slice(0, 10).replace(/-/g, '');
const diasEntre = (a: string, b: string): number => Math.round((aMs(b) - aMs(a)) / DIA);

interface Regla {
  tabla: string;
  fecha: string;
  local: string;
  visitante: string;
  /** El registro de predicciones, para saber de quién es cada partido. */
  registro: string;
  /** En qué zona guarda el día este archivo (comprobado con partidos de madrugada en UTC). */
  zona: string;
  /** Cuántos días después se busca. En una serie, solo el béisbol: un aplazado se recupera en doble jornada. */
  despues: number;
  /** Solo donde los mismos dos equipos no se repiten en el mismo campo en esa ventana. */
  antes?: number;
  /** ¿Se repite rival y campo en pocos días (series, playoffs)? */
  repite: boolean;
  guiones?: boolean;
  sinLiga?: boolean;
  /** El número de partido del día, donde hay dobles jornadas. */
  numero?: string;
}

const REGLAS: Record<string, Regla> = {
  // El baloncesto llega de ESPN y hoopR con el día en UTC: el de las 22:30 de Nueva York del 25 es del 26.
  basketball: { tabla: 'bb_games', fecha: 'game_date', local: 'home_pts', visitante: 'away_pts', registro: 'bb_prediction_log', zona: 'UTC', despues: 0, repite: true },
  baseball: { tabla: 'bsb_games', fecha: 'game_date', local: 'home_runs', visitante: 'away_runs', registro: 'bsb_prediction_log', zona: 'America/New_York', despues: 3, repite: true, numero: 'game_number' },
  nhl: { tabla: 'nhl_games', fecha: 'game_date', local: 'home_goals', visitante: 'away_goals', registro: 'nhl_prediction_log', zona: 'America/New_York', despues: 0, repite: true, guiones: true, sinLiga: true },
  // En la NFL y en las ligas de fútbol el mismo cruce en el mismo campo no se repite en días: vale el más
  // cercano. También antes: la NFL adelanta partidos al sábado, y las fuentes del fútbol guardan el día local.
  nfl: { tabla: 'naf_games', fecha: 'game_date', local: 'home_points', visitante: 'away_points', registro: 'naf_prediction_log', zona: 'America/New_York', antes: 1, despues: 4, repite: false },
  football: { tabla: 'fb_matches', fecha: 'match_date', local: 'home_goals', visitante: 'away_goals', registro: 'fb_prediction_log', zona: 'UTC', antes: 3, despues: 3, repite: false },
};

export interface Consulta {
  league: string;
  homeId: string | null;
  awayId: string | null;
  commenceTime: string | null;
  /** El id del evento en el proveedor de cuotas (upcoming_id del registro), para seguirlo si cambia de hora. */
  eventId?: string | null;
}
export interface PartidoArchivo {
  id: number;
  /** YYYYMMDD, tal como lo guarda el archivo. */
  dia: string;
  local: number;
  visitante: number;
  numero: number;
}

/** Los estadios que no están en la hora de Nueva York (códigos de Retrosheet). */
const HUSO_MLB: Record<string, string> = {
  ...Object.fromEntries(['CHA', 'CHN', 'KCA', 'MIN', 'MIL', 'SLN', 'HOU', 'TEX'].map((x) => [x, 'America/Chicago'])),
  ...Object.fromEntries(['LAN', 'ANA', 'SDN', 'SFN', 'OAK', 'ATH', 'SEA'].map((x) => [x, 'America/Los_Angeles'])),
  COL: 'America/Denver',
  ARI: 'America/Phoenix',
};

/**
 * De una doble jornada, cuál es: el archivo guarda el número (1 o 2), no la hora. El que empieza antes de las
 * 15:30 del estadio es el primero; desde las 18:00, el segundo. Entre medias puede ser cualquiera de los dos
 * (el primero de una tarde-noche o el segundo seguido): null.
 */
function numeroPorHora(iso: string, local: string): 1 | 2 | null {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: HUSO_MLB[local] ?? 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).split(':').map(Number);
  const hora = h + m / 60;
  return hora < 15.5 ? 1 : hora >= 18 ? 2 : null;
}

/** La última hora que el proveedor dio a un evento (registrado otra vez al cambiar de día), o la de la fila. */
function horaVigente(registro: string, eventId: string | null | undefined, commence: string): string {
  if (!eventId) return commence;
  const u = getDb().prepare(`SELECT commence_time AS c FROM ${registro} WHERE upcoming_id = ? AND julianday(commence_time) IS NOT NULL ORDER BY julianday(predicted_at) DESC, rowid DESC LIMIT 1`).get(eventId) as { c: string } | undefined;
  return u?.c ?? commence;
}

/** El día con el que el archivo de un deporte guardaría un partido que empieza a esa hora; null si no tiene regla. */
export const diaDelArchivo = (deporte: string, iso: string): string | null => (REGLAS[deporte] ? diaEn(iso, REGLAS[deporte].zona) : null);

export function emparejar(deporte: string, q: Consulta, ahora: Date = new Date()): PartidoArchivo | null {
  const r = REGLAS[deporte];
  if (!r || !q.homeId || !q.awayId || !q.commenceTime) return null;
  const db = getDb();
  const commence = horaVigente(r.registro, q.eventId, q.commenceTime);
  // Las dos horas: resuelto antes de la que guarda su fila, deshacerAjenas lo daría por imposible, una y otra vez.
  if (empezado(commence, ahora) !== true || empezado(q.commenceTime, ahora) !== true) return null;
  const previsto = diaEn(commence, r.zona);
  const enArchivo = (ymd: string) => (r.guiones ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : ymd);
  const liga = r.sinLiga ? [] : [q.league];
  const filas = db
    .prepare(
      `SELECT id, REPLACE(${r.fecha}, '-', '') AS dia, ${r.local} AS local, ${r.visitante} AS visitante, ${r.numero ?? '0'} AS numero
         FROM ${r.tabla}
        WHERE ${r.sinLiga ? '' : 'league = ? AND '}home_id = ? AND away_id = ? AND ${r.fecha} BETWEEN ? AND ?
          AND ${r.local} IS NOT NULL AND ${r.visitante} IS NOT NULL
        ORDER BY ${r.fecha}, numero, id`,
    )
    .all(...liga, q.homeId, q.awayId, enArchivo(masDias(previsto, -(r.antes ?? 0))), enArchivo(masDias(previsto, r.despues))) as unknown as PartidoArchivo[];
  if (!filas.length) return null;

  if (!r.repite) {
    const lejos = (f: PartidoArchivo) => Math.abs(diasEntre(previsto, f.dia));
    return filas.reduce((a, b) => (lejos(b) < lejos(a) ? b : a));
  }

  const exactas = filas.filter((f) => f.dia === previsto);
  if (!r.numero) return exactas[0] ?? null;

  // Béisbol. Un partido suelto lleva el número 0; en una doble jornada, 1 y 2, aunque solo se haya cargado uno.
  const numero = (iso: string) => numeroPorHora(iso, q.homeId!);
  if (exactas.length === 1 && exactas[0].numero === 0) return exactas[0];
  if (exactas.length) return exactas.find((f) => f.numero === numero(commence)) ?? null;

  // No está en su día: ¿falta por cargar o se aplazó? En una serie, un solo partido al día siguiente es el que
  // ya tocaba. El aplazado se recupera en una doble jornada: es el que no le corresponde a la otra predicción.
  const otras = (
    db
      .prepare(`SELECT DISTINCT commence_time AS c FROM ${r.registro} WHERE league = ? AND home_id = ? AND away_id = ? AND commence_time IS NOT NULL AND commence_time <> ?`)
      .all(...liga, q.homeId, q.awayId, commence) as { c: string }[]
  ).filter((x) => Number.isFinite(Date.parse(x.c)));
  for (const dia of new Set(filas.map((f) => f.dia))) {
    const delDia = filas.filter((f) => f.dia === dia);
    const duenos = otras.filter((x) => diaEn(x.c, r.zona) === dia);
    if (delDia.length !== 2 || duenos.length !== 1) continue;
    const suyo = numero(duenos[0].c);
    return suyo ? (delDia.find((f) => f.numero !== suyo) ?? null) : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// TENIS
// ---------------------------------------------------------------------------
export interface PartidoTenis {
  id: number;
  ganador: number;
  marcador: string | null;
  /** El día en que EMPIEZA el torneo, que es lo que guarda el archivo. */
  dia: string;
}

/** Hasta cuántos días después de su inicio se juega un torneo, por categoría (el archivo solo guarda el inicio). */
const DURACION: Record<string, number> = { G: 15, M: 14, O: 9, F: 8, A: 10 };
const DURACION_NORMAL = 7;

/** Un partido que no se jugó: hay ganador en el cuadro, pero las casas devuelven la apuesta. */
export const esWalkover = (marcador: string | null | undefined): boolean => /\bw\/?o\b|walkover/i.test(marcador ?? '');

export function emparejarTenis(q: { tour: string; p1Id: number | null; p2Id: number | null; commenceTime: string | null; torneo?: string | null }, ahora: Date = new Date()): PartidoTenis | null {
  if (q.p1Id == null || q.p2Id == null || !q.commenceTime || empezado(q.commenceTime, ahora) !== true) return null;
  const db = getDb();
  const dia = diaEn(q.commenceTime, 'UTC');
  const filas = db
    .prepare(
      `SELECT id, winner_id AS ganador, score AS marcador, tourney_date AS dia, level, round, tourney_name AS torneo FROM matches
        WHERE tour = ? AND ((winner_id = ? AND loser_id = ?) OR (winner_id = ? AND loser_id = ?)) AND tourney_date BETWEEN ? AND ?`,
    )
    .all(q.tour, q.p1Id, q.p2Id, q.p2Id, q.p1Id, masDias(dia, -15), masDias(dia, 2)) as unknown as (PartidoTenis & { level: string | null; round: string | null; torneo: string | null })[];
  const dentro = (d: string, f: { dia: string; level: string | null }) => {
    const n = diasEntre(f.dia, d);
    return n >= -2 && n <= (DURACION[f.level ?? ''] ?? DURACION_NORMAL);
  };
  const posibles = filas.filter((f) => dentro(dia, f));
  if (!posibles.length) return null;
  // El torneo más reciente que contiene ese día; uno que empieza después, solo si no hay otro.
  const empezados = posibles.filter((f) => f.dia <= dia);
  const inicio = (empezados.length ? empezados : posibles).reduce((a, b) => (b.dia > a.dia ? b : a)).dia;
  const candidatos = posibles.filter((f) => f.dia === inicio);
  // ¿Es de otra predicción anterior de los mismos dos, en otro torneo? Entonces el de ahora aún no se ha cargado.
  const otras = db
    .prepare('SELECT commence_time AS c, tournament_name AS t FROM prediction_log WHERE tour = ? AND ((p1_id = ? AND p2_id = ?) OR (p1_id = ? AND p2_id = ?)) AND commence_time IS NOT NULL')
    .all(q.tour, q.p1Id, q.p2Id, q.p2Id, q.p1Id) as { c: string; t: string | null }[];
  const propio = q.torneo ?? otras.find((x) => x.c === q.commenceTime)?.t ?? null;
  const deOtra = otras.some((x) => {
    const t = Date.parse(x.c);
    if (!Number.isFinite(t) || t >= Date.parse(q.commenceTime!) || x.t === propio) return false;
    const suDia = diaEn(x.c, 'UTC');
    return suDia >= inicio && dentro(suDia, candidatos[0]); // antes de que empiece, no es de este torneo
  });
  if (deOtra) return null;
  // En las ATP Finals los mismos dos pueden jugar el grupo y la eliminatoria, que es la del fin de semana. Con
  // uno solo cargado también se mira: si es el del grupo y se juega la final, el suyo aún no ha llegado.
  if (candidatos.length === 1 && candidatos[0].level !== 'F') return candidatos[0];
  const finDeSemana = [0, 6].includes(new Date(aMs(dia)).getUTCDay()) && diasEntre(inicio, dia) >= 5;
  const deEsa = candidatos.filter((f) => (f.round === 'RR') !== finDeSemana);
  return deEsa.length === 1 ? deEsa[0] : null;
}

// ---------------------------------------------------------------------------
// LO YA RESUELTO MAL
// ---------------------------------------------------------------------------
/** Dónde guarda cada registro el resultado que se le puso encima. */
const RESULTADO: Record<string, { registro: string; clave: string; columnas: readonly string[] }> = {
  tennis: { registro: 'prediction_log', clave: 'match_key', columnas: ['winner_id', 'match_id'] },
  football: { registro: 'fb_prediction_log', clave: 'match_key', columnas: ['home_goals', 'away_goals', 'match_id'] },
  basketball: { registro: 'bb_prediction_log', clave: 'game_key', columnas: ['home_pts', 'away_pts', 'game_id'] },
  baseball: { registro: 'bsb_prediction_log', clave: 'match_key', columnas: ['home_runs', 'away_runs', 'game_id'] },
  nfl: { registro: 'naf_prediction_log', clave: 'match_key', columnas: ['home_points', 'away_points', 'game_id'] },
  nhl: { registro: 'nhl_prediction_log', clave: 'match_key', columnas: ['home_goals', 'away_goals', 'game_id'] },
  ufc: { registro: 'ufc_prediction_log', clave: 'match_key', columnas: ['home_score', 'away_score', 'outcome', 'metodo', 'fight_id'] },
};

type FilaResuelta = Record<string, string | number | null> & { clave: string; commence_time: string | null; resolved_at: string };

/**
 * Las resueltas con el partido de otro día, en los deportes que repiten rival: el marcador guardado es el de
 * un vecino y no el del suyo. El número de partido (`game_id`) no sirve de prueba: cambia al rehacer la
 * historia. Con el suyo sin cargar, solo cuenta un vecino ANTERIOR: uno posterior pudo ser un aplazado.
 */
function ajenas(deporte: string): FilaResuelta[] {
  const r = REGLAS[deporte];
  const { registro, clave, columnas } = RESULTADO[deporte];
  if (!r?.repite) return [];
  const db = getDb();
  const enArchivo = (ymd: string) => (r.guiones ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : ymd);
  const vecinos = db.prepare(
    `SELECT REPLACE(${r.fecha}, '-', '') AS dia, ${r.local} AS local, ${r.visitante} AS visitante FROM ${r.tabla}
      WHERE ${r.sinLiga ? '' : 'league = ? AND '}home_id = ? AND away_id = ? AND ${r.fecha} BETWEEN ? AND ?`,
  );
  const filas = db.prepare(`SELECT ${clave} AS clave, league, upcoming_id, home_id, away_id, commence_time, resolved_at, ${columnas.join(', ')} FROM ${registro} WHERE resolved_at IS NOT NULL AND ${columnas[0]} IS NOT NULL AND julianday(commence_time) IS NOT NULL`).all() as unknown as FilaResuelta[];
  return filas.filter((f) => {
    const previsto = diaEn(horaVigente(registro, f.upcoming_id as string | null, f.commence_time!), r.zona);
    const cerca = vecinos.all(...(r.sinLiga ? [] : [f.league]), f.home_id, f.away_id, enArchivo(masDias(previsto, -3)), enArchivo(masDias(previsto, 3))) as { dia: string; local: number; visitante: number }[];
    const igual = (x: { local: number; visitante: number }) => x.local === f[columnas[0]] && x.visitante === f[columnas[1]];
    const suyos = cerca.filter((x) => x.dia === previsto);
    if (suyos.some(igual)) return false;
    return cerca.some((x) => x.dia !== previsto && igual(x) && (suyos.length > 0 || x.dia < previsto));
  });
}

/** ¿La historia de cada liga llega hasta la última predicción resuelta? Si no, está a medio cargar y el repaso no vale. */
function historiaCompleta(deporte: string): boolean {
  const r = REGLAS[deporte];
  const ligas = getDb().prepare(`SELECT league, MAX(commence_time) AS u FROM ${RESULTADO[deporte].registro} WHERE resolved_at IS NOT NULL AND julianday(commence_time) IS NOT NULL GROUP BY league`).all() as { league: string; u: string }[];
  const hasta = getDb().prepare(`SELECT MAX(REPLACE(${r.fecha}, '-', '')) AS u FROM ${r.tabla}${r.sinLiga ? '' : ' WHERE league = ?'}`);
  return ligas.every((l) => {
    const { u } = hasta.get(...(r.sinLiga ? [] : [l.league])) as { u: string | null };
    return u !== null && u >= masDias(diaEn(l.u, r.zona), -1);
  });
}

/**
 * Devuelve a pendiente lo que lleva el resultado de otro partido, para que se resuelva con el suyo:
 *   · siempre, lo resuelto ANTES de empezar (es imposible);
 *   · una vez por libro mayor, lo que el código de antes resolvió ya empezado con el de la víspera.
 * No toca lo que dijo el modelo (lo congelan los triggers de paper/schema.ts), solo el resultado que se le puso
 * encima, y antes deja en ingestion_runs qué filas eran y qué marcador tenían. Las apuestas ya liquidadas no
 * se reescriben: el doctor las cuenta (paper/bankroll.ts → liquidadasConOtroPartido).
 */
export function deshacerAjenas(deporte: string): number {
  const { registro, clave, columnas } = RESULTADO[deporte];
  const db = getDb();
  // Se mira antes de escribir: esto corre al servir listas, y un UPDATE sin filas pide el cerrojo igualmente.
  const malas = db.prepare(`SELECT ${clave} AS clave, commence_time, resolved_at, ${columnas.join(', ')} FROM ${registro} WHERE resolved_at IS NOT NULL AND julianday(resolved_at) < julianday(commence_time)`).all() as unknown as FilaResuelta[];
  const marca = `emparejar:revisado:${registro}`;
  const repasar = REGLAS[deporte]?.repite === true && !getMeta(marca);
  if (repasar) malas.push(...ajenas(deporte).filter((f) => !malas.some((m) => m.clave === f.clave)));
  const hecho = repasar && historiaCompleta(deporte);
  if (!malas.length && !hecho) return 0;
  // Todo o nada: el marcador que tenían se guarda en la misma transacción que lo borra.
  db.exec('SAVEPOINT ajenas');
  try {
    if (malas.length) {
      const id = empezarEjecucion('resultados:corregidos');
      terminarEjecucion(id, {
        rowsUpdated: malas.length,
        detail: `${registro}: ${malas.length} predicción(es) con el resultado de otro partido vuelven a pendiente`,
        metricas: malas.map((m) => ({ clave: m.clave, empezaba: m.commence_time, resuelta: m.resolved_at, tenia: columnas.map((c) => m[c]) })),
      });
      // `resolved_at = ?`: otro proceso pudo resolverla bien entre medias.
      const limpiar = db.prepare(`UPDATE ${registro} SET ${columnas.map((c) => `${c} = NULL`).join(', ')}, resolved_at = NULL WHERE ${clave} = ? AND resolved_at = ?`);
      for (const m of malas) limpiar.run(m.clave, m.resolved_at);
    }
    if (hecho) setMeta(marca, new Date().toISOString());
    db.exec('RELEASE ajenas');
  } catch (e) {
    db.exec('ROLLBACK TO ajenas; RELEASE ajenas');
    throw e;
  }
  return malas.length;
}
