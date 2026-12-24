// 24-dic: un nombre universitario que el archivo no tenía letra por letra acababa en OTRA universidad
// con el mismo apodo («Texas A&M Aggies» → New Mexico State, «Jackson St Tigers» → Auburn), y la app
// predecía y apostaba con el rating de esa. Regla, la misma que en el fútbol: el equipo correcto o
// ninguno, nunca otro. Los equipos de aquí tienen la forma del archivo: de la NCAA solo 50 vienen de
// /teams con su sede; el resto se rehace desde el slug, sin «&» ni paréntesis, sin sede ni abreviatura.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../test/setup.ts';

const { getDb } = await import('../../db.ts');
const { buildNameIndex, resolve } = await import('./teamNames.ts');
const { guardarHoopr } = await import('./hoopr.ts');
const { slugify } = await import('./espn.ts');

const db = getDb();
const alta = db.prepare('INSERT INTO bb_teams (id, league, name, abbreviation, location) VALUES (?, ?, ?, ?, ?)');
const conSede = (league: string, location: string, apodo: string, abbr: string) => alta.run(slugify(`${location} ${apodo}`), league, `${location} ${apodo}`, abbr, location);
const deSlug = (league: string, name: string) => alta.run(slugify(name), league, name, null, null);

const SIN_SEDE = [
  // Los correctos.
  'Texas A M Aggies', 'North Carolina A T Aggies', 'Miami Oh Redhawks', 'Jackson State Tigers', 'Michigan State Spartans', 'Penn State Nittany Lions',
  'Kansas State Wildcats', 'Mississippi State Bulldogs', 'Loyola Chicago Ramblers', 'Mount St Mary S Mountaineers', 'St John S Red Storm', 'Calumet St Joseph Crimson Wave',
  // Los que comparten apodo y se llevaban el partido.
  'New Mexico State Aggies', 'Utah State Aggies', 'Benedictine Mesa Redhawks', 'Seattle U Redhawks', 'Aurora Spartans', 'Arkansas Pine Bluff Golden Lions',
  'Abilene Christian Wildcats', 'Alabama A M Bulldogs', 'App State Mountaineers', 'Northern Arizona Lumberjacks', 'Miami Hurricanes', 'Grambling Tigers',
];
for (const liga of ['ncaab', 'ncaaw']) {
  conSede(liga, 'Auburn', 'Tigers', 'AUB');
  conSede(liga, "Hawai'i", 'Rainbow Warriors', 'HAW');
  conSede(liga, 'San José State', 'Spartans', 'SJSU');
  conSede(liga, 'Florida A&M', 'Rattlers', 'FAMU');
  for (const n of SIN_SEDE) deSlug(liga, n);
}
for (const [sede, apodo, abbr] of [['Los Angeles', 'Lakers', 'LAL'], ['LA', 'Clippers', 'LAC'], ['Portland', 'Trail Blazers', 'POR'], ['Philadelphia', '76ers', 'PHI'], ['Golden State', 'Warriors', 'GS']]) conSede('nba', sede, apodo, abbr);
conSede('wnba', 'Las Vegas', 'Aces', 'LV');
deSlug('wnba', 'Connecticut Sun');

const CASOS: [string, string][] = [
  ['Texas A&M Aggies', 'texas-a-m-aggies'],
  ['North Carolina A&T Aggies', 'north-carolina-a-t-aggies'],
  ['Miami (OH) RedHawks', 'miami-oh-redhawks'],
  ['Jackson St Tigers', 'jackson-state-tigers'],
  ['Michigan St Spartans', 'michigan-state-spartans'],
  ['Michigan St. Spartans', 'michigan-state-spartans'],
  ['Penn St Nittany Lions', 'penn-state-nittany-lions'],
  ['Kansas St Wildcats', 'kansas-state-wildcats'],
  ['Mississippi St Bulldogs', 'mississippi-state-bulldogs'],
  ['San José St Spartans', 'san-jose-state-spartans'],
  ['Loyola (Chi) Ramblers', 'loyola-chicago-ramblers'],
  ['Florida A&M Rattlers', 'florida-a-m-rattlers'],
  ["Hawai'i Rainbow Warriors", 'hawai-i-rainbow-warriors'],
];

for (const liga of ['ncaab', 'ncaaw'] as const) {
  test(`${liga}: las grafías de las casas («A&M», «(OH)», «St», «(Chi)») dan la universidad correcta`, () => {
    const idx = buildNameIndex(liga);
    assert.deepEqual(CASOS.map(([n]) => [n, resolve(idx, n)]), CASOS);
  });

  test(`${liga}: una universidad que no está en el archivo se queda sin equipo, no con otra del mismo apodo`, () => {
    const idx = buildNameIndex(liga);
    for (const n of ['NC A&T Aggies', 'Wichita St Tigers', 'Memphis Tigers', 'Norfolk St Spartans', 'Villanova Wildcats', 'Butler Bulldogs']) assert.equal(resolve(idx, n), null, n);
    // El apodo lo lleva una sola del archivo, pero la universidad es otra o no se dice.
    for (const n of ['Stephen F. Austin Lumberjacks', 'Loyola Marymount Ramblers', 'Tulsa Hurricanes', 'Rattlers', 'AUB']) assert.equal(resolve(idx, n), null, n);
  });

  test(`${liga}: «St» de «Saint» no se cambia por «State», y cada nombre del archivo se da a sí mismo`, () => {
    const idx = buildNameIndex(liga);
    assert.equal(resolve(idx, "Mount St. Mary's Mountaineers"), 'mount-st-mary-s-mountaineers');
    assert.equal(resolve(idx, "St. John's Red Storm"), 'st-john-s-red-storm');
    for (const t of db.prepare('SELECT id, name FROM bb_teams WHERE league = ?').all(liga) as { id: string; name: string }[]) assert.equal(resolve(idx, t.name), t.id);
  });
}

test('NBA y WNBA: el apodo solo sigue bastando, porque en su liga es de un solo equipo', () => {
  const nba = buildNameIndex('nba');
  assert.equal(resolve(nba, 'LA Clippers'), 'la-clippers');
  assert.equal(resolve(nba, 'Los Angeles Clippers'), 'la-clippers');
  assert.equal(resolve(nba, 'LA Lakers'), 'los-angeles-lakers');
  assert.equal(resolve(nba, 'Trail Blazers'), 'portland-trail-blazers');
  assert.equal(resolve(nba, 'Philadelphia 76ers'), 'philadelphia-76ers');
  assert.equal(resolve(nba, 'LAL'), 'los-angeles-lakers');
  const wnba = buildNameIndex('wnba');
  assert.equal(resolve(wnba, 'Las Vegas Aces'), 'las-vegas-aces');
  assert.equal(resolve(wnba, 'Connecticut Sun'), 'connecticut-sun');
  assert.equal(resolve(wnba, 'Houston Comets'), null);
});

test('un apodo o una abreviatura de dos equipos no es de ninguno; el nombre entero de otro sí gana', () => {
  conSede('nba', 'Springfield', 'Lakers', 'LAL');
  const idx = buildNameIndex('nba');
  assert.equal(resolve(idx, 'Minneapolis Lakers'), null);
  assert.equal(resolve(idx, 'LAL'), null);
  assert.equal(resolve(idx, 'Los Angeles Lakers'), 'los-angeles-lakers');
  db.prepare("DELETE FROM bb_teams WHERE league = 'nba'").run();
});

test('hoopR sobre los nombres de FiveThirtyEight (solo el apodo): cada franquicia conserva su id', () => {
  db.prepare("DELETE FROM bb_teams WHERE league = 'nba'").run();
  for (const n of ['Lakers', 'Clippers', 'Sixers', 'Trailblazers', 'Pelicans', 'Thunder']) deSlug('nba', n);
  const partido = (homeName: string, awayName: string, dia: string) => ({ season: 2007, date: dia, homeId: slugify(homeName), awayId: slugify(awayName), homeName, awayName, homePts: 100, awayPts: 90, neutral: false, isPlayoff: false });
  const r = guardarHoopr([
    partido('Los Angeles Lakers', 'LA Clippers', '20070101'),
    partido('Philadelphia 76ers', 'Portland Trail Blazers', '20070102'),
    partido('New Orleans/Oklahoma City Hornets', 'Seattle SuperSonics', '20070103'),
  ]);
  assert.equal(r.unmatched, 0);
  const filas = db.prepare("SELECT home_id AS h, away_id AS a FROM bb_games WHERE league = 'nba' ORDER BY game_date").all() as { h: string; a: string }[];
  assert.deepEqual(filas.map((f) => `${f.h} ${f.a}`), ['lakers clippers', 'sixers trailblazers', 'pelicans thunder']);
});
