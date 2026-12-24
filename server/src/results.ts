// The final score of a fixture that has already been played.
//
// ===========================================================================
// WHY THIS EXISTS
// ===========================================================================
// The schedule used to drop a match six hours after kick-off, so a game played
// this morning was gone by mid-afternoon — exactly when you most want to look up
// how it ended. The cutoff now runs to midnight (see freshness.ts), which keeps
// the card on screen; this fills in what the card should say once the game is
// over, instead of leaving a forecast for something that already happened.
//
// ===========================================================================
// ONE MATCHER, NOT TWO
// ===========================================================================
// Pairing a scheduled fixture with the archived game is exactly the job the five
// prediction resolvers already do, and it is fiddly: the two sides come from
// different feeds, so the date can differ by a day and the team ids have to be
// franchise-folded first. Writing a second matcher here would mean the card and
// the track record could disagree about whether the same game had finished.
//
// So both go through emparejar.ts: same rule, same zone, same answer. It never returns a game for
// a fixture that has not started, nor yesterday's game of the same series.
//
// WHAT THIS CANNOT DO: invent a result. Scores arrive with `update-data`, so a
// game finished ten minutes ago is not in the archive yet. The card says
// "jugado · sin resultado todavía" rather than implying the model was wrong or
// that the match never happened.

import { getDb } from './db.ts';
import { emparejar, emparejarTenis } from './emparejar.ts';
import { empezado } from './prematch/tiempo.ts';

/** A finished game's score, from the point of view of the fixture's home side. */
export interface GameResult {
  homeScore: number;
  awayScore: number;
  /** Local YYYYMMDD of the archived game, for the "is this really it" check. */
  playedOn: string;
}

export interface ResultQuery {
  league: string;
  homeId: string | null;
  awayId: string | null;
  /** The fixture's kick-off, ISO. */
  commenceTime: string | null;
}

/** ISO instant → YYYYMMDD in LOCAL time, matching how the archives store dates. */
function ymdOf(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function shiftYmd(ymd: string, days: number): string {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  d.setUTCDate(d.getUTCDate() + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
}

/** La UFC: un día a cada lado, por los husos (Abu Dabi, Australia). Los mismos dos no repiten en tres días. */
const WINDOW_DAYS = 1;

export function findGameResult(sport: string, q: ResultQuery, ahora: Date = new Date()): GameResult | null {
  if (sport === 'ufc') return findUfcResult(q, ahora);
  const g = emparejar(sport, q, ahora);
  return g ? { homeScore: g.local, awayScore: g.visitante, playedOn: g.dia } : null;
}

/**
 * La UFC: los dos luchadores en cualquier orden (el archivo los pone como la fuente; la fila, en orden
 * canónico), el mismo margen de un día. «Marcador» 1-0 para quien ganó y 0-0 para el empate o el «sin
 * resultado», desde el lado de la fila: el banco devuelve la apuesta en los dos y ¿Acertó? no lo puntúa.
 */
function findUfcResult(q: ResultQuery, ahora: Date): GameResult | null {
  if (!q.homeId || !q.awayId || empezado(q.commenceTime, ahora) !== true) return null;
  const target = ymdOf(q.commenceTime);
  if (!target) return null;
  const guion = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  const row = getDb()
    .prepare(
      `SELECT luchador_a AS a, resultado AS r, fecha AS d FROM ufc_fights
        WHERE ambigua = 0 AND ((luchador_a = ? AND luchador_b = ?) OR (luchador_a = ? AND luchador_b = ?))
          AND fecha >= ? AND fecha <= ?
        ORDER BY ABS(julianday(fecha) - julianday(?)) ASC LIMIT 1`,
    )
    .get(q.homeId, q.awayId, q.awayId, q.homeId, guion(shiftYmd(target, -WINDOW_DAYS)), guion(shiftYmd(target, WINDOW_DAYS)), guion(target)) as
    | { a: string; r: 'A' | 'B' | 'EMPATE' | 'NC'; d: string }
    | undefined;
  if (!row) return null;
  if (row.r === 'EMPATE' || row.r === 'NC') return { homeScore: 0, awayScore: 0, playedOn: row.d.replace(/-/g, '') };
  const ganaHome = (row.r === 'A') === (row.a === q.homeId);
  return { homeScore: ganaHome ? 1 : 0, awayScore: ganaHome ? 0 : 1, playedOn: row.d.replace(/-/g, '') };
}

/**
 * Tennis, which does not have a home side.
 *
 * The archive records a WINNER and a LOSER rather than two slots, so the answer
 * is an id, not a pair of scores. Either ordering has to be tried: the fixture
 * says "p1 vs p2" and the archive says whoever won.
 */
export interface TennisResult {
  winnerId: number;
  /** The set score as the archive recorded it, when it has one. */
  score: string | null;
  playedOn: string;
}

export function findTennisResult(tour: string, p1Id: number | null, p2Id: number | null, commenceTime: string | null, ahora: Date = new Date()): TennisResult | null {
  const m = emparejarTenis({ tour, p1Id, p2Id, commenceTime }, ahora);
  return m ? { winnerId: m.ganador, score: m.marcador, playedOn: m.dia } : null;
}

/**
 * Has this fixture's start time passed?
 *
 * Separate from "do we have a result", because the two differ for a couple of
 * hours every time and the card needs to say which state it is in: a match that
 * has started but has no score yet is being played, not missing.
 */
export function hasStarted(commenceTime: string | null, now = Date.now()): boolean {
  if (!commenceTime) return false;
  const t = new Date(commenceTime).getTime();
  return Number.isFinite(t) && t <= now;
}
