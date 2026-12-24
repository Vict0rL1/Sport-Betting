// Doble jornada en MLB Stats API (24-dic): el primero se guardaba con número 0, como un partido suelto, y
// Retrosheet lo guarda con 1. El mismo partido podía entrar dos veces, y nada decía que el día tenía dos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../test/setup.ts';

const { ingestMlbSeason } = await import('./mlbStatsApi.ts');
const { getDb } = await import('../../db.ts');

const juego = (n: number, doble: 'N' | 'Y' | 'S', hr: number, final = true) => ({
  officialDate: '2026-08-12', gameNumber: n, doubleHeader: doble, status: { abstractGameState: final ? 'Final' : 'Preview' }, venue: { name: 'x' },
  teams: { home: { score: hr, team: { abbreviation: 'BOS', name: 'Red Sox' } }, away: { score: 1, team: { abbreviation: 'NYY', name: 'Yankees' } } },
});
const filas = () => (getDb().prepare('SELECT game_number AS n, home_runs AS h FROM bsb_games ORDER BY game_number').all() as { n: number; h: number }[]).map((r) => [r.n, r.h]);

test('un partido suelto es el 0; en una doble jornada, 1 y 2, aunque el primero se guardara antes como suelto', async (t) => {
  let dia: unknown[] = [juego(1, 'N', 9)];
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ dates: [{ games: dia }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
  await ingestMlbSeason(2026);
  assert.deepEqual(filas(), [[0, 9]]);
  // Se añade un segundo partido ese día: el que ya estaba pasa a ser el primero, no se repite.
  dia = [juego(1, 'S', 9), juego(2, 'S', 0, false)];
  await ingestMlbSeason(2026);
  assert.deepEqual(filas(), [[1, 9]]);
  dia = [juego(1, 'S', 9), juego(2, 'S', 0)];
  await ingestMlbSeason(2026);
  assert.deepEqual(filas(), [[1, 9], [2, 0]]);
});

test('si la fuente no marca la doble jornada, el segundo no borra el primero (revisión data-guardian)', async (t) => {
  getDb().exec('DELETE FROM bsb_games');
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ dates: [{ games: [juego(1, 'N', 9), juego(2, 'N', 4)] }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
  await ingestMlbSeason(2026);
  assert.deepEqual(filas(), [[0, 9], [2, 4]]);
});

// ---------------------------------------------------------------------------
// 24-dic: la base publicada tenía 0 partidos de MLB de 2026. La petición no pedía el equipo (hydrate=team), así
// que podía llegar sin abreviatura, y sin ella se descartaba cada partido.
// ---------------------------------------------------------------------------
const { TEAM_NAMES } = await import('./retrosheet.ts');

/** Los 30 clubes como los da la fuente: id numérico, nombre y abreviatura. */
const CLUBES: [number, string, string][] = [
  [108, 'Los Angeles Angels', 'LAA'], [109, 'Arizona Diamondbacks', 'AZ'], [110, 'Baltimore Orioles', 'BAL'], [111, 'Boston Red Sox', 'BOS'],
  [112, 'Chicago Cubs', 'CHC'], [113, 'Cincinnati Reds', 'CIN'], [114, 'Cleveland Guardians', 'CLE'], [115, 'Colorado Rockies', 'COL'],
  [116, 'Detroit Tigers', 'DET'], [117, 'Houston Astros', 'HOU'], [118, 'Kansas City Royals', 'KC'], [119, 'Los Angeles Dodgers', 'LAD'],
  [120, 'Washington Nationals', 'WSH'], [121, 'New York Mets', 'NYM'], [133, 'Athletics', 'ATH'], [134, 'Pittsburgh Pirates', 'PIT'],
  [135, 'San Diego Padres', 'SD'], [136, 'Seattle Mariners', 'SEA'], [137, 'San Francisco Giants', 'SF'], [138, 'St. Louis Cardinals', 'STL'],
  [139, 'Tampa Bay Rays', 'TB'], [140, 'Texas Rangers', 'TEX'], [141, 'Toronto Blue Jays', 'TOR'], [142, 'Minnesota Twins', 'MIN'],
  [143, 'Philadelphia Phillies', 'PHI'], [144, 'Atlanta Braves', 'ATL'], [145, 'Chicago White Sox', 'CWS'], [146, 'Miami Marlins', 'MIA'],
  [147, 'New York Yankees', 'NYY'], [158, 'Milwaukee Brewers', 'MIL'],
];
type Equipo = { id: number; name: string; abbreviation?: string };
const partido = (fecha: string, home: Equipo, away: Equipo, extra: Record<string, unknown> = {}) => ({
  officialDate: fecha, gameNumber: 1, doubleHeader: 'N', status: { abstractGameState: 'Final', detailedState: 'Final' },
  teams: { home: { score: 5, team: home }, away: { score: 3, team: away } }, ...extra,
});
const responde = (games: unknown[]) => async () => new Response(JSON.stringify({ dates: games.length ? [{ games }] : [] }), { status: 200, headers: { 'content-type': 'application/json' } });
const equiposGuardados = () => (getDb().prepare('SELECT home_id AS h, away_id AS a FROM bsb_games ORDER BY id').all() as { h: string; a: string }[]).map((r) => [r.h, r.a]);

for (const conAbreviatura of [false, true]) {
  test(`los 30 clubes entran con su código de Retrosheet ${conAbreviatura ? 'con' : 'sin'} abreviatura`, async (t) => {
    getDb().exec('DELETE FROM bsb_games; DELETE FROM bsb_teams');
    const eq = ([id, name, abbreviation]: [number, string, string]): Equipo => (conAbreviatura ? { id, name, abbreviation } : { id, name });
    const juegos = Array.from({ length: 15 }, (_, i) => partido('2026-04-10', eq(CLUBES[2 * i]), eq(CLUBES[2 * i + 1])));
    t.mock.method(globalThis, 'fetch', responde(juegos));
    const r = await ingestMlbSeason(2026);
    assert.equal(r.games, 15);
    const codigos = equiposGuardados().flat();
    // El mismo club que en el archivo: el apodo coincide («Red Sox», «Athletics»…), no solo que el código exista.
    CLUBES.forEach(([, nombre], i) => {
      const enArchivo = TEAM_NAMES[codigos[i]];
      assert.ok(enArchivo, `${nombre}: ${codigos[i]} no es un código de Retrosheet`);
      assert.equal(enArchivo.split(' ').at(-1), nombre.split(' ').at(-1), `${nombre} guardado como ${codigos[i]}`);
      if (nombre !== 'Athletics') assert.equal(enArchivo, nombre);
    });
    assert.deepEqual([...new Set(codigos)].sort(), Object.keys(TEAM_NAMES).filter((c) => c !== 'FLO' && c !== 'MON').sort());
  });
}

test('la petición pide el equipo y lleva tiempo máximo', async (t) => {
  const f = t.mock.method(globalThis, 'fetch', responde([partido('2026-04-10', { id: 147, name: 'New York Yankees' }, { id: 111, name: 'Boston Red Sox' })]));
  await ingestMlbSeason(2026);
  const [url, init] = f.mock.calls[0].arguments as unknown as [string, RequestInit | undefined];
  assert.deepEqual(new URL(url).searchParams.get('hydrate')?.split(','), ['team', 'probablePitcher', 'linescore', 'decisions']);
  assert.ok(init?.signal instanceof AbortSignal, 'una petición colgada retenía el béisbol hasta el corte de 25 minutos');
});

test('lo que falta por jugar también se reconoce sin abreviatura', async (t) => {
  t.mock.method(globalThis, 'fetch', responde([
    partido('2026-04-10', { id: 147, name: 'New York Yankees' }, { id: 111, name: 'Boston Red Sox' }),
    partido('2026-04-11', { id: 147, name: 'New York Yankees' }, { id: 111, name: 'Boston Red Sox' }, { status: { abstractGameState: 'Preview' } }),
  ]));
  await ingestMlbSeason(2026);
  const fila = getDb().prepare("SELECT home_id AS h, away_id AS a FROM remaining_fixtures WHERE sport = 'baseball' AND fixture_date = '20260411'").all() as { h: string; a: string }[];
  assert.deepEqual(fila.map((x) => [x.h, x.a]), [['NYA', 'BOS']]);
});

test('un equipo que no se reconoce, o cuyo id contradice su abreviatura, no se guarda y se dice cuál es', async (t) => {
  getDb().exec('DELETE FROM bsb_games');
  t.mock.method(globalThis, 'fetch', responde([
    partido('2026-04-10', { id: 147, name: 'New York Yankees', abbreviation: 'NYY' }, { id: 111, name: 'Boston Red Sox', abbreviation: 'BOS' }),
    partido('2026-04-10', { id: 116, name: 'Detroit Tigers', abbreviation: 'DET' }, { id: 145, name: 'Chicago White Sox', abbreviation: 'CHC' }),
    partido('2026-04-10', { id: 9999, name: 'Equipo Nuevo' }, { id: 142, name: 'Minnesota Twins' }),
  ]));
  const r = await ingestMlbSeason(2026);
  assert.deepEqual(equiposGuardados(), [['NYA', 'BOS']]);
  assert.deepEqual(r.sinReconocer, ['Chicago White Sox (145, CHC)', 'Equipo Nuevo (9999)']);
});
