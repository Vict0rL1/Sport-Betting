// La historia del baloncesto: descargar TODO primero y escribir después (lote A, A5).
//
// Antes el script borraba bb_games, bb_teams y bb_team_ratings de cada liga y DESPUÉS
// descargaba, que son minutos. Mientras tanto el ciclo pre-partido (cada 15 min) registraba
// predicciones con Elo inicial (1500 contra 1500) en bb_prediction_log y prediction_snapshots,
// que son inmutables: quedaban para siempre. Ahora cada liga se reconstruye en UNA
// transacción —borrar, insertar, recalcular sus ratings— cuando ya está todo en memoria; si
// la descarga falla, la base queda como estaba.

import { getDb } from '../../db.ts';
import type { LeagueConfig } from '../types.ts';
import { descargarEspn, guardarEspn } from '../ingest/espn.ts';
import { cargarFiveThirtyEight, guardarFiveThirtyEight } from '../ingest/fivethirtyeight.ts';
import { cargarHoopr, guardarHoopr } from '../ingest/hoopr.ts';
import { recomputeBasketballRatings } from '../ratings.ts';

export type FuenteHistoria = 'auto' | 'espn' | '538';

export interface OpcionesHistoria {
  leagues: LeagueConfig[];
  /** Años de temporada de ESPN (la NBA 2024-25 es 2025). */
  seasons: number[];
  source: FuenteHistoria;
  /** `fetch` inyectable para ESPN (los tests no salen a la red). */
  fetch?: typeof fetch;
  /** Espera inyectable entre los reintentos de ESPN. */
  esperar?: (ms: number) => Promise<void>;
  log?: (linea: string) => void;
}

export interface ResultadoHistoria {
  /** Partidos guardados en total. */
  total: number;
  /** Ligas que se quedaron sin datos nuevos (la base no se tocó para ellas). */
  fallidas: string[];
  /** Equipos con rating por liga. */
  ratings: Record<string, number>;
  porLiga: Record<string, { teams: number; games: number; fuente: string }>;
}

/** Lo descargado de una liga, listo para guardarse: cada parte escribe sin transacción propia. */
interface Plan {
  fuente: string;
  partidos: PartidoBajado[];
  guardar: () => { teams: number; games: number };
}

type PartidoBajado = { season: number; isPlayoff: boolean };

/** Por debajo de esto no es ESPN corrigiendo un partido suelto: es una descarga a medias. */
const MINIMO_DE_LO_GUARDADO = 0.9;
/** La postemporada son pocos partidos y los fallos sueltos pesan más: aquí solo se para una caída entera. */
const MINIMO_DE_POSTEMPORADA = 0.5;

/**
 * Por qué una descarga NO puede sustituir a lo guardado, o null si puede (24-dic). Con la lista de
 * equipos bien y los calendarios caídos llegaban 0 partidos, y la liga entera se cambiaba por eso.
 * Temporada a temporada, y la postemporada aparte: la que está en curso, o unos playoffs, son menos
 * del 10 % del total y se perderían sin que se notara. Solo las temporadas pedidas: las demás se van
 * de la ventana a propósito.
 */
function descargaCorta(league: string, seasons: number[], partidos: PartidoBajado[], postDejadas: number[] = []): string | null {
  if (partidos.length === 0) return 'la descarga no trae ningún partido';
  const guardados = getDb().prepare('SELECT COUNT(*) AS total, COALESCE(SUM(is_playoff), 0) AS post FROM bb_games WHERE league = ? AND season = ?');
  for (const season of seasons) {
    const hay = guardados.get(league, season) as { total: number; post: number };
    const trae = partidos.filter((p) => p.season === season);
    const post = trae.filter((p) => p.isPlayoff).length;
    if (trae.length < hay.total * MINIMO_DE_LO_GUARDADO) return `la descarga trae ${trae.length} partidos de ${season} y hay ${hay.total} guardados`;
    // Si se dejó de preguntar a media postemporada, lo que falta no son fallos sueltos.
    if (post < hay.post * (postDejadas.includes(season) ? 1 : MINIMO_DE_POSTEMPORADA)) return `la descarga trae ${post} partidos de postemporada de ${season} y hay ${hay.post} guardados`;
  }
  return null;
}

/** Los equipos que jugaron la última temporada guardada de una liga. */
function equiposDeLaUltima(league: string): Set<string> {
  const filas = getDb()
    .prepare(
      `WITH u AS (SELECT league, home_id, away_id FROM bb_games WHERE league = ? AND season = (SELECT MAX(season) FROM bb_games WHERE league = ?))
       SELECT home_id AS id FROM u UNION SELECT away_id FROM u`,
    )
    .all(league, league) as { id: string }[];
  return new Set(filas.map((x) => x.id));
}

/** La reserva llama a los equipos de otra forma que lo guardado: se deshace, no es un fallo de la base. */
class OtrosIds extends Error {}

export async function actualizarHistoriaBaloncesto(o: OpcionesHistoria): Promise<ResultadoHistoria> {
  const log = o.log ?? ((l: string) => console.log(l));
  const db = getDb();
  const out: ResultadoHistoria = { total: 0, fallidas: [], ratings: {}, porLiga: {} };

  for (const league of o.leagues) {
    log(`\n▸ ${league.label}`);
    if (!league.espn) {
      log('  sin fuente de resultados disponible: se mostrarán los partidos y las cuotas del\n  mercado, pero no habrá modelo Elo. La app lo indica en la interfaz.');
      continue;
    }

    // 1. Todo a memoria. Nada de esto toca la base.
    const plan: Plan[] = [];
    if (o.source === '538') {
      if (league.id !== 'nba') {
        log('  --source 538 solo cubre la NBA; se omite.');
        continue;
      }
    } else {
      try {
        const d = await descargarEspn(league, o.seasons, { fetch: o.fetch, esperar: o.esperar, log });
        const corta = descargaCorta(league.id, o.seasons, d.games, d.postemporadasDejadas);
        if (corta) throw new Error(`${corta}; no se sustituye lo que hay`);
        plan.push({ fuente: 'espn', partidos: d.games, guardar: () => guardarEspn(league, d) });
      } catch (e) {
        log(`  ⚠️  ESPN falló para ${league.id}: ${(e as Error).message}`);
        if (o.source === 'espn') {
          out.fallidas.push(league.id);
          continue;
        }
      }
    }
    if (plan.length === 0 && league.id === 'nba') {
      // Fallbacks, in the order that leaves the ratings least stale. FiveThirtyEight FIRST, and
      // the order is load-bearing: it carries the deep history AND establishes the canonical
      // team ids that hoopR then resolves into (see basketball/ingest/teamNames.ts).
      try {
        const games = await cargarFiveThirtyEight();
        plan.push({
          fuente: 'fivethirtyeight',
          partidos: games,
          guardar: () => {
            const r = guardarFiveThirtyEight(games);
            log(`  FiveThirtyEight: ${r.games} partidos reales (${r.from}–${r.to}), ${r.teams} franquicias`);
            return r;
          },
        });
      } catch (e) {
        log(`  ⚠️  ${(e as Error).message}`);
      }
      if (o.source !== '538') {
        try {
          const games = await cargarHoopr({ fromSeason: 2003 });
          if (games.length > 0) {
            plan.push({
              fuente: 'hoopr',
              partidos: games,
              guardar: () => {
                const r = guardarHoopr(games);
                log(
                  `  hoopR (GitHub, fuente ESPN): ${r.games} partidos, temporadas ${r.seasons[0]}–${r.seasons[r.seasons.length - 1]} — hasta ${r.through}` +
                    (r.unmatched > 0 ? `  ⚠️  ${r.unmatched} sin emparejar` : ''),
                );
                return r;
              },
            });
          }
        } catch (e) {
          log(`  ⚠️  hoopR falló: ${(e as Error).message}`);
        }
        // La reserva tampoco sustituye a algo mejor: sin hoopR, FiveThirtyEight acaba en 2015.
        const corta = plan.length > 0 ? descargaCorta(league.id, o.seasons, plan.flatMap((p) => p.partidos)) : null;
        if (corta) {
          log(`  ⚠️  La reserva no llega: ${corta}; no se sustituye lo que hay`);
          plan.length = 0;
        }
      }
    }
    if (plan.length === 0) {
      out.fallidas.push(league.id);
      continue;
    }

    // 2. UNA transacción por liga: borrar, guardar y recalcular sus ratings. Entre el BEGIN y el
    // COMMIT nadie ve la liga vacía; si algo falla, se deshace todo.
    const antes = equiposDeLaUltima(league.id);
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM bb_games WHERE league = ?').run(league.id);
      db.prepare('DELETE FROM bb_teams WHERE league = ?').run(league.id);
      db.prepare('DELETE FROM bb_team_ratings WHERE league = ?').run(league.id);
      let games = 0;
      let teams = 0;
      for (const parte of plan) {
        const r = parte.guardar();
        games += r.games;
        teams = Math.max(teams, r.teams);
      }
      // La reserva de la NBA no usa los ids de ESPN («thunder» por «oklahoma-city-thunder»). Cambiarlos dejaba los
      // próximos partidos apuntando a equipos que ya no existen, y sus predicciones, a 1500 contra 1500, entraban en
      // el libro mayor, que no se corrige (data-guardian, 24-dic). A mano (`--source 538`) sí se puede.
      if (o.source !== '538' && plan[0].fuente !== 'espn') {
        // Contra todas las temporadas: en la última pueden no haber jugado los treinta todavía.
        const sigue = db.prepare('SELECT 1 FROM bb_games WHERE league = ? AND (home_id = ? OR away_id = ?) LIMIT 1');
        const perdidos = [...antes].filter((id) => !sigue.get(league.id, id, id));
        if (perdidos.length > 0) throw new OtrosIds(`la reserva trae otros ids de equipo (falta ${perdidos.slice(0, 3).join(', ')}); no se sustituye lo que hay`);
      }
      const ratings = recomputeBasketballRatings({ leagues: [league.id], enTransaccion: true });
      db.exec('COMMIT');
      out.ratings[league.id] = ratings[league.id] ?? 0;
      out.porLiga[league.id] = { teams, games, fuente: plan.map((p) => p.fuente).join('+') };
      out.total += games;
      log(`  equipos: ${teams}, partidos: ${games}, con rating: ${out.ratings[league.id]} (${out.porLiga[league.id].fuente})`);
    } catch (e) {
      db.exec('ROLLBACK');
      if (!(e instanceof OtrosIds)) throw e;
      log(`  ⚠️  ${e.message}`);
      out.fallidas.push(league.id);
    }
  }
  return out;
}
