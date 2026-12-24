// Resolve a feed's team name to our own slug.
//
// Three sources spell the same franchise three ways: FiveThirtyEight writes the
// bare nickname ("Lakers"), hoopR/ESPN the full name ("Los Angeles Lakers"), and a
// bookmaker feed sometimes "LA Lakers". Left unresolved that is not a cosmetic
// problem — it splits one franchise into three ids, each with a third of the
// history and its own wrong Elo, and it stores the same game more than once.
//
// It happened: adding hoopR alongside FiveThirtyEight took the NBA from 45 teams to
// 98, with the Lakers holding 6,023 games as `lakers` (1948-2015) and another 2,134
// as `los-angeles-lakers` (2002-2026). `npm run verify:data` now has a check for
// exactly that shape.
//
// Lifted out of odds.ts, which had it privately, once a second caller needed it.
// Football keeps its equivalent in the same place under the same name.

import { getDb } from '../../db.ts';
import type { LeagueId } from '../types.ts';

/** Solo letras y números, como slugify (24-dic): el archivo rehace muchos nombres desde el slug, sin «&» ni «(». */
export function normalize(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Ligas universitarias: cientos de equipos y apodos repetidos, así que el apodo solo no identifica a nadie. */
const COLLEGE: ReadonlySet<LeagueId> = new Set<LeagueId>(['ncaab', 'ncaaw']);

/** Name or nickname → team id. In the NCAA the nicknames go apart, each with its school part. */
export type NameIndex = Map<string, string> & { byNickname?: Map<string, { id: string; school: string[] }> };

/**
 * Index of a league's teams by several spellings, because feeds disagree:
 * "Los Angeles Lakers", "LA Lakers" and "Lakers" all mean one team. Matching on
 * the full name plus the last word (the nickname) covers the realistic cases
 * without fuzzy matching, which would happily confuse the two Los Angeles teams.
 */
export function buildNameIndex(league: LeagueId): NameIndex {
  const rows = getDb()
    .prepare('SELECT id, name, abbreviation, location FROM bb_teams WHERE league = ?')
    .all(league) as unknown as {
    id: string;
    name: string;
    abbreviation: string | null;
    location: string | null;
  }[];
  const idx: NameIndex = new Map<string, string>();
  for (const r of rows) {
    const k = normalize(r.name);
    if (k && !idx.has(k)) idx.set(k, r.id);
  }
  // Un apodo o una abreviatura que reclaman dos equipos no es de ninguno (24-dic): antes ganaba el
  // primero, y «Jackson St Tigers» era Auburn. Y nunca tapa un nombre entero.
  const short = new Map<string, string | null>();
  const add = (key: string, id: string) => {
    const k = normalize(key);
    if (k) short.set(k, short.has(k) && short.get(k) !== id ? null : id);
  };
  const school = new Map<string, string[]>();
  for (const r of rows) {
    if (r.abbreviation) add(r.abbreviation, r.id);
    // Nickname = the name minus its location prefix.
    if (r.location && r.name.startsWith(r.location)) {
      add(r.name.slice(r.location.length).trim(), r.id);
      school.set(r.id, normalize(r.location).split(' '));
    } else {
      const words = r.name.split(/\s+/);
      if (words.length > 1) add(words[words.length - 1], r.id);
      school.set(r.id, normalize(words.slice(0, -1).join(' ')).split(' '));
    }
  }
  if (COLLEGE.has(league)) idx.byNickname = new Map();
  for (const [k, id] of short) {
    if (!id || idx.has(k)) continue;
    if (idx.byNickname) idx.byNickname.set(k, { id, school: school.get(id)! });
    else idx.set(k, id);
  }
  return idx;
}

/** «Loyola (Chi)» y «Loyola Chicago»: palabra por palabra, iguales o una abreviatura de la otra. */
function sameSchool(a: string[], b: string[]): boolean {
  const abbreviates = (x: string, y: string) => x.length >= 3 && y.startsWith(x);
  return a.slice(0, b.length).every((w, i) => w === b[i] || abbreviates(w, b[i]) || abbreviates(b[i], w));
}

export function resolve(idx: NameIndex, name: string): string | null {
  let n = normalize(name);
  if (idx.has(n)) return idx.get(n)!;
  // Las casas escriben «Michigan St». Después del nombre tal cual: en «Mount St Mary's» es «Saint».
  if (idx.byNickname) {
    n = n.replace(/ st /g, ' state ');
    if (idx.has(n)) return idx.get(n)!;
  }
  // "LA Clippers" vs "Los Angeles Clippers": try the trailing nickname.
  const words = n.split(' ');
  for (let take = 1; take <= Math.min(2, words.length - 1); take++) {
    const tail = words.slice(words.length - take).join(' ');
    if (!idx.byNickname) {
      if (idx.has(tail)) return idx.get(tail)!;
      continue;
    }
    // En la NCAA el apodo no basta: si la universidad no coincide, mejor sin equipo que con otro.
    const hit = idx.byNickname.get(tail);
    if (hit && sameSchool(words.slice(0, -take), hit.school)) return hit.id;
  }
  return null;
}
