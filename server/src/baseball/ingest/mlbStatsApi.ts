// Current-season MLB results from MLB's own public Stats API.
//
// WHY THIS EXISTS
// ---------------
// Retrosheet is authoritative and complete, and it publishes AFTER a season ends.
// On its own that means the app's ratings are permanently a season out of date —
// which for baseball is not a rounding error, it is the difference between rating
// this year's rotation and last year's.
//
// So the two sources split the job the same way football's do:
//
//   Retrosheet     — the deep history the model was fitted and validated on.
//                    Verified game by game (npm run verify:bsb).
//   MLB Stats API  — the season in progress, plus tomorrow's announced starters.
//                    Free, no key, no registration.
//
// Both write into the same table with the same UNIQUE key, so a game that later
// appears in Retrosheet does not duplicate the one taken from the live feed.
//
// VERIFICATION NOTE
// -----------------
// statsapi.mlb.com is not reachable from the environment this was written in
// (only GitHub is), so this client is written to fail loudly and specifically
// rather than quietly: it checks the fields it needs by name and reports which
// ones were missing, instead of ingesting a season of 0-0 games. The parser it
// backs up — Retrosheet — is the one that was validated against real data.

import { getDb } from '../../db.ts';
import { guardarCalendario } from '../../simulation/calendario.ts';
import { baseballConfig } from '../../config.ts';
import { diasDeTemporada } from '../../doctor/checks.ts';
import { senalDeTiempo } from '../../oddsApi.ts';
import type { LeagueId } from '../types.ts';

/** MLB's own three-letter codes against Retrosheet's, where they differ. */
const MLB_TO_RETROSHEET: Record<string, string> = {
  AZ: 'ARI', CWS: 'CHA', CHC: 'CHN', KC: 'KCA', LAD: 'LAN', LAA: 'ANA',
  NYY: 'NYA', NYM: 'NYN', SD: 'SDN', SF: 'SFN', STL: 'SLN', TB: 'TBA',
  WSH: 'WAS', ATH: 'OAK',
};

function retrosheetCode(abbr: string): string {
  const a = (abbr ?? '').toUpperCase();
  return MLB_TO_RETROSHEET[a] ?? a;
}

/**
 * Id numérico de MLB → código de Retrosheet, para cuando el equipo llega sin abreviatura (24-dic).
 *
 * FUENTE: los `team.id` de statsapi.mlb.com, que no cambian aunque el club cambie de ciudad. Desde donde se
 * escribió no se llega a esa API, así que no salen de una respuesta real: cada código se cotejó con el equipo del
 * mismo nombre en `bsb_teams` (29 iguales, y los Athletics como «Oakland Athletics»), y `equipoRetrosheet` comprueba
 * cada id con la abreviatura cuando vienen los dos. 133, los Athletics: OAK, como arriba y como los resuelven las
 * cuotas, aunque Retrosheet use ATH desde 2025.
 */
const MLB_ID_TO_RETROSHEET: Record<number, string> = {
  108: 'ANA', 109: 'ARI', 110: 'BAL', 111: 'BOS', 112: 'CHN', 113: 'CIN', 114: 'CLE', 115: 'COL', 116: 'DET', 117: 'HOU',
  118: 'KCA', 119: 'LAN', 120: 'WAS', 121: 'NYN', 133: 'OAK', 134: 'PIT', 135: 'SDN', 136: 'SEA', 137: 'SFN', 138: 'SLN',
  139: 'TBA', 140: 'TEX', 141: 'TOR', 142: 'MIN', 143: 'PHI', 144: 'ATL', 145: 'CHA', 146: 'MIA', 147: 'NYA', 158: 'MIL',
};

/**
 * El código de Retrosheet de un equipo de la API: por su abreviatura y, si no la trae, por su id. '' si no se
 * reconoce o si los dos se contradicen: un partido sin guardar se ve; uno guardado con otro equipo, no.
 */
export function equipoRetrosheet(team: any): string {
  const porAbreviatura = retrosheetCode(team?.abbreviation ?? '');
  const porId = MLB_ID_TO_RETROSHEET[team?.id] ?? '';
  if (porAbreviatura && porId && porAbreviatura !== porId) return '';
  return porAbreviatura || porId;
}

/** Aplazado o cancelado: la API lo da como 'Final', pero no se jugó. */
const NO_JUGADO = /postponed|cancel/i;

/** La respuesta llegó y no dejó ningún partido. `debidos`: los que ya tendrían que estar; null si no traía calendario. */
class SinPartidosMlb extends Error {
  constructor(mensaje: string, readonly debidos: number | null) {
    super(mensaje);
  }
}

/**
 * ¿Es un fallo que esta pasada no haya traído ni un partido? Solo con la temporada en marcha (24-dic): antes del
 * primer partido y en el parón es lo normal. Manda el calendario de la propia respuesta, porque el primer día
 * cambia cada año (el 7 de abril en 2022, el 18 de marzo en 2025); sin él, las fechas de siempre.
 */
export function esFalloSinPartidos(season: number, error: unknown, ahora: Date = new Date()): boolean {
  if (season !== ahora.getUTCFullYear()) return false;
  const debidos = error instanceof SinPartidosMlb ? error.debidos : null;
  // Partidos que ya se jugaron y no se han podido guardar: un fallo en cualquier mes. Si la fuente no contesta o
  // viene vacía, solo en las fechas de la temporada.
  return debidos == null ? diasDeTemporada('Béisbol', ahora) != null : debidos > 0;
}

export interface LiveIngestResult {
  games: number;
  withStarters: number;
  season: number;
  through: string | null;
  /** Equipos que no se supieron traducir; sus partidos no se guardaron. */
  sinReconocer: string[];
}

/**
 * Ingest every completed game of a season.
 *
 * `hydrate=team,probablePitcher,linescore` gets the team code, the score and the starters in one
 * request per date range, which keeps this to a handful of calls for a whole
 * season rather than one per game.
 */
export async function ingestMlbSeason(
  season: number,
  league: LeagueId = 'mlb',
  ahora: Date = new Date(),
): Promise<LiveIngestResult> {
  const base = baseballConfig.history.mlbStatsApi;
  const url =
    `${base}/schedule?sportId=1&season=${season}` +
    `&startDate=${season}-02-01&endDate=${season}-12-01` +
    `&gameType=R&hydrate=team,probablePitcher,linescore,decisions`;

  const res = await fetch(url, { signal: senalDeTiempo(4) }); // la temporada entera en una respuesta
  if (!res.ok) throw new Error(`MLB Stats API: HTTP ${res.status} (${url})`);
  const data = (await res.json()) as any;
  const dates = data?.dates;
  if (!Array.isArray(dates)) {
    throw new Error(
      'La respuesta de MLB Stats API no trae "dates". ' +
        `Claves recibidas: ${Object.keys(data ?? {}).join(', ') || '(ninguna)'}`,
    );
  }

  const db = getDb();
  const insertTeam = db.prepare(
    `INSERT INTO bsb_teams (id, league, name) VALUES (?, ?, ?)
     ON CONFLICT(league, id) DO UPDATE SET name = excluded.name`,
  );
  const insertPitcher = db.prepare(
    `INSERT INTO bsb_pitchers (id, league, name) VALUES (?, ?, ?)
     ON CONFLICT(league, id) DO UPDATE SET name = excluded.name`,
  );
  const insertGame = db.prepare(
    `INSERT INTO bsb_games
       (league, season, game_date, game_number, home_id, away_id, home_runs, away_runs,
        home_sp, away_sp, site)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(league, game_date, game_number, home_id, away_id) DO UPDATE SET
       home_runs = excluded.home_runs, away_runs = excluded.away_runs,
       home_sp = COALESCE(excluded.home_sp, bsb_games.home_sp),
       away_sp = COALESCE(excluded.away_sp, bsb_games.away_sp)`,
  );

  const quitarSuelto = db.prepare('DELETE FROM bsb_games WHERE league = ? AND game_date = ? AND home_id = ? AND away_id = ? AND game_number = 0');

  let games = 0;
  let withStarters = 0;
  let through: string | null = null;
  let skippedNoScore = 0;
  const sinReconocer = new Set<string>();
  // Lo que ya tendría que estar terminado: con un día de margen, porque el último de la noche acaba al día siguiente en UTC.
  const limite = new Date(ahora.getTime() - 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
  let enCalendario = 0;
  let debidos = 0;
  /** Lo que queda por jugar (Fase 4.6): va a remaining_fixtures, nunca a bsb_games. */
  const pendientes: { fecha: string; homeId: string; awayId: string; neutral: boolean }[] = [];

  db.exec('BEGIN');
  try {
    for (const day of dates) {
      for (const g of day?.games ?? []) {
        // Only finished regular-season games. A postponed or in-progress game with
        // a 0-0 linescore would otherwise be ingested as a real tie.
        const state = g?.status?.abstractGameState;
        const d = String(g?.officialDate ?? g?.gameDate ?? '').slice(0, 10).replace(/-/g, '');
        enCalendario++;
        if (!NO_JUGADO.test(g?.status?.detailedState ?? '') && (state === 'Final' || (d && d < limite))) debidos++;
        if (state !== 'Final') {
          const h = equipoRetrosheet(g?.teams?.home?.team);
          const a = equipoRetrosheet(g?.teams?.away?.team);
          if (state === 'Preview' && h && a && d) pendientes.push({ fecha: d, homeId: h, awayId: a, neutral: false });
          continue;
        }

        const home = g?.teams?.home;
        const away = g?.teams?.away;
        const homeId = equipoRetrosheet(home?.team);
        const awayId = equipoRetrosheet(away?.team);
        const homeRuns = home?.score;
        const awayRuns = away?.score;
        for (const [id, t] of [[homeId, home?.team], [awayId, away?.team]] as [string, any][]) {
          if (!id) sinReconocer.add(`${t?.name ?? 'sin nombre'} (${[t?.id ?? 'sin id', t?.abbreviation].filter(Boolean).join(', ')})`);
        }
        if (!homeId || !awayId || typeof homeRuns !== 'number' || typeof awayRuns !== 'number') {
          skippedNoScore++;
          continue;
        }

        const date = d;
        if (!date) continue;
        if (!through || date > through) through = date;

        for (const [id, name] of [
          [homeId, home?.team?.name],
          [awayId, away?.team?.name],
        ] as [string, string | undefined][]) {
          insertTeam.run(id, league, name ?? id);
        }

        // MLB numbers its players; Retrosheet uses its own ids. Prefixing keeps
        // the two id spaces from ever colliding, at the cost of a live-feed
        // pitcher and his Retrosheet record being separate rows until Retrosheet
        // publishes — which is honest, since the two have different histories.
        const spId = (p: any): string | null =>
          p?.id != null ? `mlb${p.id}` : null;
        const homeSp = spId(home?.probablePitcher);
        const awaySp = spId(away?.probablePitcher);
        for (const [id, p] of [
          [homeSp, home?.probablePitcher],
          [awaySp, away?.probablePitcher],
        ] as [string | null, any][]) {
          if (id) insertPitcher.run(id, league, p?.fullName ?? id);
        }
        if (homeSp && awaySp) withStarters++;

        // Como Retrosheet: 0 el partido suelto; 1 y 2 en una doble jornada. Con el primero en 0, las dos fuentes lo
        // guardaban dos veces y nada decía que faltaba el segundo (24-dic). Si ya estaba como suelto, se sustituye.
        const doble = g?.doubleHeader === 'Y' || g?.doubleHeader === 'S' || Number(g?.gameNumber ?? 0) > 1;
        if (doble && Number(g?.gameNumber ?? 1) === 1) quitarSuelto.run(league, date, homeId, awayId);
        insertGame.run(
          league,
          season,
          date,
          doble ? Number(g?.gameNumber ?? 1) : 0,
          homeId,
          awayId,
          homeRuns,
          awayRuns,
          homeSp,
          awaySp,
          g?.venue?.name ?? null,
        );
        games++;
      }
    }
    db.exec('COMMIT');
    if (pendientes.length) guardarCalendario('baseball', league, season, pendientes, 'mlb-stats-api');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  if (games === 0) {
    throw new SinPartidosMlb(
      `MLB Stats API devolvió ${dates.length} fechas pero ningún partido terminado para ${season}` +
        (skippedNoScore > 0 ? ` (${skippedNoScore} sin marcador o equipo utilizable)` : '') +
        (sinReconocer.size > 0 ? `; equipos sin reconocer: ${[...sinReconocer].slice(0, 5).join(', ')}` : ''),
      enCalendario > 0 ? debidos : null,
    );
  }
  return { games, withStarters, season, through, sinReconocer: [...sinReconocer] };
}
