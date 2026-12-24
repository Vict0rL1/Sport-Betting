// Current-season basketball results and team info from ESPN's public API.
//
// Free, no key, and it covers every league in config/basketball.json that has an
// `espn` slug — NBA, WNBA and both NCAA divisions. It is the source of ratings for
// games being played now; the FiveThirtyEight file next door is deep history for
// fitting, and stops in 2015.
//
// TWO ENDPOINTS, CHOSEN FOR REQUEST COUNT
// ---------------------------------------
//   • /teams                       → one request per league for the registry.
//   • /teams/{id}/schedule?season=&seasontype= → every game of one team in one
//     season: the regular season (2) and the postseason (3), one request each.
//
// The obvious alternative — walking the daily scoreboard — costs ~250 requests
// per season instead of ~30, for the same data. Each game comes back twice (once
// per team), which the UNIQUE constraint on bb_games collapses for free.
//
// VERIFICATION NOTE: the environment this was written in cannot reach ESPN, so
// the parsing is tested against fixtures captured in ESPN's real response shape
// and every field is read defensively — a payload that doesn't match fails with a
// message naming what was missing, instead of writing empty rows.

import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db.ts';
import { RAW_DIR, basketballConfig } from '../../config.ts';
import { senalDeTiempo } from '../../oddsApi.ts';
import type { LeagueConfig, LeagueId } from '../types.ts';

/** Where a manually captured JSON payload can be dropped. Postseason schedules end in `-post`. */
export const MANUAL_DIR = path.join(RAW_DIR, 'basketball', 'espn');

function base(league: LeagueConfig): string {
  if (!league.espn) throw new Error(`La liga ${league.id} no tiene fuente ESPN configurada.`);
  return `${basketballConfig.history.espnBase}/${league.espn.sport}/${league.espn.league}`;
}

/** Lo que se espera antes de cada reintento de un 429 o un 5xx (24-dic). Corto: son cientos de peticiones. */
const ESPERAS_MS = [1_000, 3_000];
/**
 * Calendarios seguidos sin respuesta con los que se deja la liga. Reintentar uno a uno los cientos que
 * quedan pasaría de los 25 minutos del planificador, que mata la pasada antes de llegar a la reserva.
 */
const MAX_SEGUIDOS = 5;

/**
 * Equipos que se piden a la vez. Con la postemporada son unas 2.300 peticiones por pasada, y de una en una
 * bastaba con que ESPN tardara 0,65 s para que el planificador matara la pasada a los 25 minutos (24-dic).
 */
const A_LA_VEZ = 4;

const dormir = (ms: number): Promise<void> => new Promise((listo) => setTimeout(listo, ms));

class EspnHttpError extends Error {
  constructor(public readonly status: number, url: string) {
    super(`ESPN HTTP ${status} en ${url}`);
  }
}

async function getJson(url: string, f: typeof fetch, esperar: (ms: number) => Promise<void>, esperas = ESPERAS_MS): Promise<unknown> {
  for (let intento = 0; ; intento++) {
    const res = await f(url, { headers: { accept: 'application/json' }, signal: senalDeTiempo() });
    if (res.ok) return res.json();
    const pasajero = res.status === 429 || res.status >= 500;
    if (!pasajero || intento >= esperas.length) throw new EspnHttpError(res.status, url);
    await esperar(esperas[intento]);
  }
}

/** Team name → slug, matching the ids used elsewhere. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export interface ParsedTeam {
  id: string; // our slug
  espnId: string;
  name: string;
  abbreviation: string | null;
  location: string | null;
  logo: string | null;
}

/**
 * Pull teams out of ESPN's /teams payload.
 * Shape: { sports: [ { leagues: [ { teams: [ { team: {...} } ] } ] } ] }
 */
export function parseTeams(payload: unknown): ParsedTeam[] {
  const root = payload as {
    sports?: { leagues?: { teams?: { team?: Record<string, unknown> }[] }[] }[];
  };
  const entries = root?.sports?.[0]?.leagues?.[0]?.teams;
  if (!Array.isArray(entries)) {
    throw new Error(
      'Respuesta de ESPN inesperada: no encuentro sports[0].leagues[0].teams. ' +
        '¿Cambió el formato de la API o la respuesta es un error HTML?',
    );
  }
  const out: ParsedTeam[] = [];
  for (const e of entries) {
    const t = e?.team as Record<string, unknown> | undefined;
    if (!t) continue;
    const name = String(t.displayName ?? t.name ?? '').trim();
    const espnId = String(t.id ?? '').trim();
    if (!name || !espnId) continue;
    const logos = t.logos as { href?: string }[] | undefined;
    out.push({
      id: slugify(name),
      espnId,
      name,
      abbreviation: t.abbreviation ? String(t.abbreviation) : null,
      location: t.location ? String(t.location) : null,
      logo: logos?.[0]?.href ?? null,
    });
  }
  return out;
}

export interface ParsedGame {
  date: string; // YYYYMMDD
  season: number;
  homeName: string;
  awayName: string;
  homePts: number;
  awayPts: number;
  neutral: boolean;
  isPlayoff: boolean;
}

/**
 * Partes de la temporada en ESPN. Se piden las dos por su nombre (24-dic): sin decir cuál, el archivo
 * se quedaba sin los playoffs de la NBA ni el torneo masculino de la NCAA.
 */
const TEMPORADA_REGULAR = 2;
const POSTEMPORADA = 3;

/** ISO timestamp → YYYYMMDD (UTC). */
function isoToYmd(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return (
    `${d.getUTCFullYear()}` +
    `${String(d.getUTCMonth() + 1).padStart(2, '0')}` +
    `${String(d.getUTCDate()).padStart(2, '0')}`
  );
}

/**
 * Pull completed games out of ESPN's team-schedule payload.
 * Shape: { events: [ { date, competitions: [ { neutralSite, competitors: [...],
 *          status: { type: { completed } } } ], seasonType: { type } } ] }
 *
 * Unfinished games are skipped: a scheduled fixture has no score, and storing it
 * as 0–0 would poison every rating that touched it.
 *
 * `pedida` es la parte de la temporada que se pidió: solo cuenta si el partido no dice la suya.
 */
export function parseSchedule(payload: unknown, season: number, forfaits?: Set<string>, pedida?: number): ParsedGame[] {
  const root = payload as { events?: Record<string, unknown>[] };
  const events = root?.events;
  if (!Array.isArray(events)) return [];
  const out: ParsedGame[] = [];

  for (const ev of events) {
    const comps = ev.competitions as Record<string, unknown>[] | undefined;
    const comp = comps?.[0];
    if (!comp) continue;

    const status = comp.status as { type?: { completed?: boolean } } | undefined;
    const completedFlag =
      status?.type?.completed ??
      ((ev.status as { type?: { completed?: boolean } } | undefined)?.type?.completed as
        | boolean
        | undefined);
    if (completedFlag !== true) continue;

    const competitors = comp.competitors as Record<string, unknown>[] | undefined;
    if (!Array.isArray(competitors) || competitors.length < 2) continue;

    const home = competitors.find((c) => c.homeAway === 'home');
    const away = competitors.find((c) => c.homeAway === 'away');
    if (!home || !away) continue;

    const nameOf = (c: Record<string, unknown>) => {
      const t = c.team as Record<string, unknown> | undefined;
      return String(t?.displayName ?? t?.name ?? '').trim();
    };
    const scoreOf = (c: Record<string, unknown>) => {
      // ESPN returns the score as a string, or as { value, displayValue }.
      const raw = c.score as unknown;
      const n =
        typeof raw === 'object' && raw !== null
          ? Number((raw as { value?: unknown }).value)
          : Number(raw);
      return Number.isFinite(n) ? n : NaN;
    };

    const homeName = nameOf(home);
    const awayName = nameOf(away);
    const homePts = scoreOf(home);
    const awayPts = scoreOf(away);
    const date = isoToYmd(String(comp.date ?? ev.date ?? ''));
    if (!homeName || !awayName || !date) continue;
    if (!Number.isFinite(homePts) || !Number.isFinite(awayPts)) continue;
    // A tie is impossible in basketball; a 0–0 "completed" game is bad data.
    if (homePts === awayPts) continue;
    // Un forfait no es un partido (nocturno «Datos», fallo 7): ESPN lo da por acabado con 2–0 (NCAA
    // femenina: USC 2–0 Northwestern, 16/1/2025), y entraba en los ratings como una victoria por 2. En
    // un partido jugado nadie acaba con 0 puntos. Se salta, y quien pasa `forfaits` sabe cuáles.
    if (Math.min(homePts, awayPts) === 0) {
      forfaits?.add(`${date}|${slugify(homeName)}|${slugify(awayName)}`);
      continue;
    }

    const seasonType = (ev.seasonType ?? comp.seasonType) as
      | { type?: number; name?: string }
      | undefined;
    const tipo = seasonType ? seasonType.type : pedida;
    const isPlayoff =
      tipo === POSTEMPORADA || /post|playoff/i.test(String(seasonType?.name ?? ''));

    out.push({
      date,
      season,
      homeName,
      awayName,
      homePts,
      awayPts,
      neutral: comp.neutralSite === true,
      isPlayoff,
    });
  }
  return out;
}

/** A manually captured payload for offline/blocked networks. */
function manualPayload(name: string): unknown | null {
  const file = path.join(MANUAL_DIR, `${name}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export interface EspnResult {
  league: LeagueId;
  teams: number;
  games: number;
  seasons: number[];
}

/** Lo descargado de ESPN para una liga, todavía sin tocar la base. */
export interface DescargaEspn {
  teams: ParsedTeam[];
  games: ParsedGame[];
  seasons: number[];
  /** Forfaits que ESPN daba por partidos acabados (un equipo con 0 puntos): no se guardan. */
  forfaits?: number;
  /** Calendarios que no contestaron: sus partidos solo están si los trajo el rival. */
  fallidos: number;
  /** Lo mismo de la postemporada, aparte: una que aún no ha empezado puede contestar con un error. */
  fallidosPostemporada: number;
  /** Temporadas cuya postemporada se dejó de pedir a medias porque no contestaba. */
  postemporadasDejadas: number[];
}

export interface OpcionesDescarga {
  /** `fetch` inyectable: los tests no salen a la red. */
  fetch?: typeof fetch;
  /** Espera inyectable entre reintentos: los tests no esperan de verdad. */
  esperar?: (ms: number) => Promise<void>;
  log?: (linea: string) => void;
}

/**
 * Descargar equipos y partidos acabados de una liga, A MEMORIA (lote A, A5). No escribe
 * nada: la base se toca después, en una transacción, cuando ya está todo descargado.
 * `seasons` son años de temporada de ESPN (la NBA 2024-25 es 2025).
 */
export async function descargarEspn(league: LeagueConfig, seasons: number[], opts: OpcionesDescarga = {}): Promise<DescargaEspn> {
  const f = opts.fetch ?? fetch;
  const esperar = opts.esperar ?? dormir;
  const log = opts.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  const root = base(league);

  const teamsPayload = manualPayload(`${league.id}-teams`) ?? (await getJson(`${root}/teams`, f, esperar));
  const teams = parseTeams(teamsPayload);
  if (teams.length === 0) {
    throw new Error(`ESPN no devolvió equipos para ${league.id}.`);
  }

  const games: ParsedGame[] = [];
  const done = new Set<string>();
  const forfaits = new Set<string>();
  const regular = { fallidos: 0, seguidos: 0, ultimo: '' };
  const post = { fallidos: 0, seguidos: 0, ultimo: '' };
  const dejadas = new Set<number>();
  /** Un calendario, o null si no contestó (contado: antes un fallo era «sin partidos»). */
  const calendario = async (url: string, cuenta: typeof regular): Promise<unknown | null> => {
    try {
      // La postemporada que no contesta no deja la liga, pero tampoco se espera por ella equipo a equipo.
      const p = await getJson(url, f, esperar, cuenta.seguidos >= MAX_SEGUIDOS ? [] : ESPERAS_MS);
      if (!Array.isArray((p as { events?: unknown } | null)?.events)) throw new Error(`ESPN contestó sin calendario en ${url}`);
      cuenta.seguidos = 0;
      return p;
    } catch (e) {
      cuenta.fallidos++;
      cuenta.ultimo = (e as Error).message;
      // Un 404 es una respuesta («ese equipo no tiene calendario»), no una fuente caída.
      if (!(e instanceof EspnHttpError && e.status === 404)) cuenta.seguidos++;
      return null;
    }
  };
  const apuntar = (payload: unknown | null, season: number, pedida: number) => {
    if (!payload) return;
    for (const g of parseSchedule(payload, season, forfaits, pedida)) {
      const key = `${g.date}|${slugify(g.homeName)}|${slugify(g.awayName)}`;
      if (done.has(key)) continue; // same game seen from the other team
      done.add(key);
      games.push(g);
    }
  };
  for (const season of seasons) {
    for (let i = 0; i < teams.length; i += A_LA_VEZ) {
      const grupo = teams.slice(i, i + A_LA_VEZ).map((team) => {
        const captura = `${league.id}-schedule-${team.espnId}-${season}`;
        return { captura, aMano: manualPayload(captura), url: `${root}/teams/${team.espnId}/schedule?season=${season}&seasontype=` };
      });
      // A la vez se piden; se apuntan siempre en el orden de los equipos.
      const deRegular = await Promise.all(grupo.map((g) => g.aMano ?? calendario(`${g.url}${TEMPORADA_REGULAR}`, regular)));
      for (const p of deRegular) apuntar(p, season, TEMPORADA_REGULAR);
      if (regular.seguidos >= MAX_SEGUIDOS) {
        const motivo = `${regular.seguidos} calendarios seguidos sin respuesta; el último: ${regular.ultimo}`;
        // La más nueva puede no existir todavía (la WNBA de 2027 en diciembre): se deja de preguntar por
        // ella y las demás valen. Si ya tenía partidos guardados, actualizar.ts no deja que se pierdan.
        if (season < Math.max(...seasons)) throw new Error(motivo);
        log(`  ⚠️  ${league.name} ${season}: ${motivo}`);
        regular.seguidos = 0;
        break;
      }
      // Quien deja el calendario a mano está sin red: su postemporada, también a mano o ninguna.
      // Si la postemporada no contesta, se pregunta solo al primer grupo de cada temporada: colgada, cada grupo son
      // 30 s, y con todos la pasada se pasaba de los 25 minutos sin renovar ninguna liga (data-guardian, 24-dic).
      if (i > 0 && post.seguidos >= MAX_SEGUIDOS) {
        post.fallidos += grupo.length;
        dejadas.add(season);
        continue;
      }
      const dePost = await Promise.all(grupo.map((g) => manualPayload(`${g.captura}-post`) ?? (g.aMano ? null : calendario(`${g.url}${POSTEMPORADA}`, post))));
      for (const p of dePost) apuntar(p, season, POSTEMPORADA);
    }
    log(`  ${league.name} ${season}: ${games.length} partidos acumulados`);
  }
  if (forfaits.size) log(`  ${league.name}: ${forfaits.size} forfait(s) (un equipo con 0 puntos): no se guardan como partidos`);
  if (regular.fallidos) log(`  ⚠️  ${league.name}: ${regular.fallidos} calendario(s) sin respuesta de ESPN`);
  if (post.fallidos) log(`  ${league.name}: ${post.fallidos} calendario(s) de postemporada sin respuesta (normal si la temporada aún no la tiene)`);
  return { teams, games, seasons, forfaits: forfaits.size, fallidos: regular.fallidos, fallidosPostemporada: post.fallidos, postemporadasDejadas: [...dejadas] };
}

/**
 * Guardar lo descargado en bb_teams y bb_games. SIN transacción propia: quien llama la abre
 * (actualizar.ts la comparte con el borrado y el recálculo de ratings de la liga).
 */
export function guardarEspn(league: LeagueConfig, d: DescargaEspn): { teams: number; games: number } {
  const db = getDb();
  const insertTeam = db.prepare(
    `INSERT INTO bb_teams (id, league, name, abbreviation, location, conference, division, logo)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)
     ON CONFLICT(league, id) DO UPDATE SET
       name = excluded.name, abbreviation = excluded.abbreviation,
       location = excluded.location, logo = excluded.logo`,
  );
  for (const t of d.teams) {
    insertTeam.run(t.id, league.id, t.name, t.abbreviation, t.location, t.logo);
  }

  const insertGame = db.prepare(
    `INSERT INTO bb_games
       (league, season, game_date, home_id, away_id, home_pts, away_pts, neutral, is_playoff, overtimes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(league, game_date, home_id, away_id) DO NOTHING`,
  );
  let games = 0;
  for (const g of d.games) {
    insertGame.run(
      league.id,
      g.season,
      g.date,
      slugify(g.homeName),
      slugify(g.awayName),
      g.homePts,
      g.awayPts,
      g.neutral ? 1 : 0,
      g.isPlayoff ? 1 : 0,
    );
    games++;
  }

  // Any team that appears in a game but not in /teams (renamed, or a college
  // opponent outside the division) still needs a row, or the UI shows a bare slug.
  const missing = db
    .prepare(
      `SELECT DISTINCT id FROM (
         SELECT home_id AS id FROM bb_games WHERE league = ?
         UNION SELECT away_id AS id FROM bb_games WHERE league = ?
       ) WHERE id NOT IN (SELECT id FROM bb_teams WHERE league = ?)`,
    )
    .all(league.id, league.id, league.id) as unknown as { id: string }[];
  for (const m of missing) {
    const pretty = m.id
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    insertTeam.run(m.id, league.id, pretty, null, null, null);
  }

  return { teams: d.teams.length + missing.length, games };
}

/** Descargar y guardar, en una transacción. (El script usa actualizar.ts, que además borra y recalcula.) */
export async function ingestEspnLeague(league: LeagueConfig, seasons: number[], opts: OpcionesDescarga = {}): Promise<EspnResult> {
  const d = await descargarEspn(league, seasons, opts);
  const db = getDb();
  db.exec('BEGIN');
  try {
    const r = guardarEspn(league, d);
    db.exec('COMMIT');
    return { league: league.id, ...r, seasons };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
