// Grafías de las casas que no encontraban a su club (24-dic): el partido salía sin predicción y nadie lo
// sabía. Los ids y los nombres son los del archivo publicado, con sus vecinos parecidos (los dos Sporting,
// los dos Vitória, los dos de Los Ángeles…). Sin red: la descarga simulada contesta 404.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../../test/setup.ts';

const { getDb } = await import('../../db.ts');
const { ingestFootballData } = await import('./footballData.ts');
const { ALIAS_REVISADOS, buildTeamIndex, resolveTeam, sembrarAliasRevisados } = await import('./teamNames.ts');

const ARCHIVO: Record<string, [id: string, name: string][]> = {
  bundesliga: [['1899-hoffenheim', 'TSG 1899 Hoffenheim'], ['1-mainz-05', '1. FSV Mainz 05'], ['07-elversberg', 'SV 07 Elversberg'], ['1-koln', '1. FC Köln'], ['schalke-04', 'FC Schalke 04']],
  bundesliga2: [['07-elversberg', 'SV 07 Elversberg'], ['darmstadt-98', 'SV Darmstadt 98']],
  mls: [['los-angeles-galaxy', 'Los Angeles Galaxy'], ['los-angeles', 'Los Angeles FC'], ['dc-united', 'DC United'], ['minnesota-united', 'Minnesota United']],
  primeira: [['sporting-clube-de-portugal', 'Sporting Clube de Portugal'], ['sporting-clube-de-braga', 'Sporting Clube de Braga'], ['vitoria-guimaraes', 'Vitória Guimarães'], ['vitoria-setubal', 'Vitória Setúbal']],
  brasileirao: [['atletico-mg', 'Atletico-MG'], ['atletico-go', 'Atletico GO'], ['athletico-pr', 'Athletico-PR'], ['bragantino', 'Bragantino']],
  epl: [['manchester-united', 'Manchester United FC'], ['manchester-city', 'Manchester City FC']],
};
const eq = getDb().prepare('INSERT INTO fb_teams (id, league, name) VALUES (?, ?, ?)');
for (const [league, equipos] of Object.entries(ARCHIVO)) for (const [id, name] of equipos) eq.run(id, league, name);

const de = (league: string, nombre: string) => resolveTeam(buildTeamIndex(league as never), nombre);
const CASAS: [league: string, nombre: string, id: string][] = [
  ['bundesliga', 'TSG Hoffenheim', '1899-hoffenheim'],
  ['bundesliga', 'FSV Mainz 05', '1-mainz-05'],
  ['bundesliga', 'SV Elversberg', '07-elversberg'],
  ['bundesliga2', 'SV Elversberg', '07-elversberg'],
  ['mls', 'LA Galaxy', 'los-angeles-galaxy'],
  ['mls', 'D.C. United', 'dc-united'],
  ['primeira', 'Sporting Lisbon', 'sporting-clube-de-portugal'],
  ['primeira', 'Braga', 'sporting-clube-de-braga'],
  ['brasileirao', 'Atletico Mineiro', 'atletico-mg'],
];

test('la ingesta de football-data siembra las grafías revisadas y cada una encuentra a su club, aunque la fuente no conteste', async () => {
  simularFetch(() => new Response('no', { status: 404 }));
  try {
    for (const id of Object.keys(ARCHIVO)) await ingestFootballData({ id, footballData: { kind: 'main', div: 'X' } } as never, [2020]);
  } finally {
    simularFetch(null);
  }
  for (const [league, nombre, id] of CASAS) assert.equal(de(league, nombre), id, `${league}: ${nombre}`);
  assert.equal(CASAS.length, ALIAS_REVISADOS.length, 'cada alias de la lista tiene su comprobación aquí');
  const fuentes = getDb().prepare('SELECT DISTINCT fuente FROM fb_team_aliases').all() as { fuente: string }[];
  assert.deepEqual(fuentes.map((f) => f.fuente), ['revisado']);
});

test('lo ambiguo sigue sin pareja, y los vecinos siguen siendo ellos', () => {
  assert.equal(de('epl', 'Manchester'), null);
  assert.equal(de('primeira', 'Sporting'), null);
  // «Vitória SC» (Guimarães) no está en la lista: sin «SC» es «vitoria», igual que «Vitória FC» (Setúbal).
  assert.equal(de('primeira', 'Vitória SC'), null);
  assert.equal(de('primeira', 'Vitória FC'), null);
  assert.equal(de('brasileirao', 'Atletico'), null);
  // Una grafía revisada vale tal cual, no como prefijo: «LA FC» (sin «FC», «la») no es el Galaxy.
  assert.equal(de('mls', 'LA FC'), null);
  assert.equal(de('primeira', 'Bragantino'), null);
  assert.equal(de('mls', 'Los Angeles FC'), 'los-angeles');
  assert.equal(de('mls', 'Minnesota United'), 'minnesota-united');
  assert.equal(de('primeira', 'Sporting Clube de Braga'), 'sporting-clube-de-braga');
  assert.equal(de('brasileirao', 'Bragantino'), 'bragantino');
});

test('una grafía revisada no tapa un nombre, ni lo aprendido por los partidos, ni crea un club que no existe', () => {
  const db = getDb();
  const L = ALIAS_REVISADOS[0].league;
  assert.equal(L, 'bundesliga');
  const poner = (alias: string, teamId: string, fuente: string) =>
    db.prepare('INSERT OR REPLACE INTO fb_team_aliases (league, alias, team_id, fuente, season, updated_at) VALUES (?, ?, ?, ?, NULL, ?)').run(L, alias, teamId, fuente, 'x');
  // La misma grafía, ya aprendida para otro club: no se reescribe.
  poner('TSG Hoffenheim', '1-koln', 'football-data');
  sembrarAliasRevisados(L);
  assert.equal(de(L, 'TSG Hoffenheim'), '1-koln');
  // Otra grafía con la misma clave («FSV Mainz 05 FC»): gana lo aprendido, se haya escrito antes o después.
  poner('FSV Mainz 05 FC', '1-koln', 'football-data');
  assert.equal(de(L, 'FSV Mainz 05'), '1-koln');
  // El nombre de un equipo que ya existe manda sobre cualquier alias.
  poner('Schalke 04', '1-koln', 'revisado');
  assert.equal(de(L, 'Schalke 04'), 'schalke-04');
  // Sin el club en la liga, no se siembra nada.
  db.exec("DELETE FROM fb_team_aliases WHERE league = 'mls'; DELETE FROM fb_teams WHERE league = 'mls' AND id = 'dc-united'");
  sembrarAliasRevisados('mls');
  const sembrados = db.prepare("SELECT alias FROM fb_team_aliases WHERE league = 'mls'").all() as { alias: string }[];
  assert.deepEqual(sembrados.map((a) => a.alias), ['LA Galaxy']);
});
