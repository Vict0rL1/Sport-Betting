// Matching a feed's spelling of a club to the team already in the database.
//
// Every football feed writes clubs differently — "Manchester United FC" in
// footballcsv, "Man United" at football-data.co.uk, "Man Utd" in the FPL data,
// "Manchester United" from the bookmakers. Shared here so all of them agree, and
// so that fixing one feed's spelling fixes it everywhere.

import { getDb } from '../../db.ts';
import type { LeagueId } from '../types.ts';

/** Strip accents, punctuation and the club suffixes feeds disagree about. */
export function normalizeTeamName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|afc|sc|ac|ss|as|cd|ud|rcd|club|de|the)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildTeamIndex(league: LeagueId): Map<string, string> {
  const rows = getDb()
    .prepare('SELECT id, name FROM fb_teams WHERE league = ?')
    .all(league) as unknown as { id: string; name: string }[];
  const idx = new Map<string, string>();
  for (const r of rows) {
    const k = normalizeTeamName(r.name);
    if (k && !idx.has(k)) idx.set(k, r.id);
    // The id is itself a slug of some source's spelling, so index it too.
    const s = normalizeTeamName(r.id.replace(/-/g, ' '));
    if (s && !idx.has(s)) idx.set(s, r.id);
  }
  // Lo que aprendió football-data por los partidos en común («Napoli» → ssc-napoli; ver
  // footballData.ts). Después de los nombres y los ids, y sin tapar ninguno: un alias solo añade
  // grafías. Solo si el equipo sigue existiendo (tras un --rebuild, lo vuelve a escribir la ingesta).
  const alias = getDb()
    .prepare(
      `SELECT a.alias, a.team_id FROM fb_team_aliases a
         JOIN fb_teams t ON t.league = a.league AND t.id = a.team_id
        WHERE a.league = ?
        -- Los revisados a mano, al final: no tapan lo aprendido por los partidos.
        ORDER BY a.fuente = 'revisado', a.alias`,
    )
    .all(league) as unknown as { alias: string; team_id: string }[];
  for (const a of alias) {
    const k = normalizeTeamName(a.alias);
    if (k && !idx.has(k)) idx.set(k, a.team_id);
  }
  return idx;
}

/**
 * Grafías de las casas que ni coinciden ni son prefijo de las del archivo, revisadas una a una contra los
 * clubes del archivo publicado (24-dic: «TSG Hoffenheim» no encontraba a «TSG 1899 Hoffenheim», y sus
 * partidos salían sin predicción toda la temporada). `npm run doctor` lista los nombres que siguen sin club.
 *
 * Solo entra una grafía cuya clave (normalizeTeamName) señala a un club y a ninguno más. Por eso falta
 * «Vitória SC»: sin «SC» se queda en «vitoria», la misma clave que «Vitória FC», que es el otro Vitória (el de
 * Setúbal); un club equivocado es peor que ninguno.
 */
export const ALIAS_REVISADOS: { league: LeagueId; alias: string; teamId: string }[] = [
  { league: 'bundesliga', alias: 'TSG Hoffenheim', teamId: '1899-hoffenheim' },
  { league: 'bundesliga', alias: 'FSV Mainz 05', teamId: '1-mainz-05' },
  { league: 'bundesliga', alias: 'SV Elversberg', teamId: '07-elversberg' },
  { league: 'bundesliga2', alias: 'SV Elversberg', teamId: '07-elversberg' },
  { league: 'mls', alias: 'LA Galaxy', teamId: 'los-angeles-galaxy' },
  { league: 'mls', alias: 'D.C. United', teamId: 'dc-united' },
  { league: 'primeira', alias: 'Sporting Lisbon', teamId: 'sporting-clube-de-portugal' },
  { league: 'primeira', alias: 'Braga', teamId: 'sporting-clube-de-braga' },
  { league: 'brasileirao', alias: 'Atletico Mineiro', teamId: 'atletico-mg' },
];

/** Valen tal cual, nunca como prefijo: con «LA Galaxy» en el índice, «LA FC» (sin «FC», «la») caería en el Galaxy. */
const SOLO_EXACTAS = new Set(ALIAS_REVISADOS.map((a) => normalizeTeamName(a.alias)));

/** Guarda los de una liga en fb_team_aliases: solo si el club existe, y sin reescribir una grafía que ya esté. */
export function sembrarAliasRevisados(league: LeagueId): void {
  const poner = getDb().prepare(
    `INSERT INTO fb_team_aliases (league, alias, team_id, fuente, season, updated_at)
     SELECT league, ?, id, 'revisado', NULL, ? FROM fb_teams WHERE league = ? AND id = ?
     ON CONFLICT(league, alias) DO NOTHING`,
  );
  for (const a of ALIAS_REVISADOS) if (a.league === league) poner.run(a.alias, new Date().toISOString(), league, a.teamId);
}

/**
 * El id que tiene hoy un club guardado con otro: al unir dos nombres, uno se retira y queda como alias. Las filas
 * del libro mayor y el seguimiento no se reescriben; se leen con este.
 */
export function idActual(league: LeagueId, id: string, indice?: Map<string, string>): string {
  if (getDb().prepare('SELECT 1 FROM fb_teams WHERE league = ? AND id = ?').get(league, id)) return id;
  return (indice ?? buildTeamIndex(league)).get(normalizeTeamName(id.replace(/-/g, ' '))) ?? id;
}

/**
 * Resolve a feed's club name to a team id, or null.
 *
 * Prefix matching is allowed because a feed's shorter name is usually a prefix of
 * ours ("Man City" / "Manchester City FC") — but ONLY when it leaves exactly one
 * candidate. Anything looser cheerfully merges the two Manchester clubs, and a
 * silently wrong team is far worse than an unmatched one.
 */
export function resolveTeam(idx: Map<string, string>, name: string): string | null {
  const n = normalizeTeamName(name);
  if (!n) return null;
  if (idx.has(n)) return idx.get(n)!;
  const hits = [...idx.entries()].filter(([k]) => !SOLO_EXACTAS.has(k) && (k.startsWith(n) || n.startsWith(k)));
  const ids = new Set(hits.map(([, id]) => id));
  return ids.size === 1 ? [...ids][0] : null;
}
