// 4-dic: lo mismo que en el fútbol y el baloncesto. Una pasada frenada por el presupuesto no cambia los
// partidos reales por los de demostración.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../../test/setup.ts';

const { refreshBaseballOdds } = await import('./odds.ts');
const { getDb, setMeta, getMeta } = await import('../../db.ts');
const { readOddsReason } = await import('../../oddsReason.ts');

const cabeceras = { 'x-requests-remaining': '480', 'x-requests-used': '20', 'content-type': 'application/json' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cabeceras });
const SPORTS = [{ key: 'baseball_mlb', group: 'Baseball', title: 'MLB', active: true, has_outrights: false }];
const kickoff = new Date(Date.now() + 2 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const MLB = {
  id: 'mlb-1', sport_key: 'baseball_mlb', commence_time: kickoff, home_team: 'Local Sintético', away_team: 'Visitante Sintético',
  bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Local Sintético', price: 1.9 }, { name: 'Visitante Sintético', price: 1.95 }] }] }],
};
const filas = () => getDb().prepare('SELECT id, source FROM bsb_upcoming WHERE commence_time >= ? ORDER BY id').all(new Date().toISOString()) as { id: string; source: string }[];

test('béisbol: una pasada frenada por el presupuesto conserva los partidos reales', async () => {
  getDb().exec('DELETE FROM bsb_upcoming');
  setMeta('odds:requestsRemaining', '480');
  simularFetch((url) => (url.includes('/v4/sports/?') ? json(200, SPORTS) : json(200, [MLB])));
  const r = await refreshBaseballOdds(true);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['mlb-1', 'live']]);
  const antes = getMeta('bsb_odds_refreshed_at');
  setMeta('odds:requestsRemaining', '0');
  const r2 = await refreshBaseballOdds(false);
  assert.equal(r2.source, 'live');
  assert.deepEqual(r2.conservadas, ['mlb']);
  assert.equal(readOddsReason('bsb_').reason, 'presupuesto', 'la causa sobrevive');
  assert.equal(getMeta('bsb_odds_refreshed_at'), antes, 'no se renovó nada');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['mlb-1', 'live']], 'sin demostración en lugar del partido real');
});

// data-guardian (4-dic): sin pedir los abridores (no había nada nuevo), no se puede apuntar que hubo cero.
test('béisbol: una pasada que no pidió los abridores no dice que no los hay', async () => {
  const { getMeta } = await import('../../db.ts');
  setMeta('bsb_probables', '7');
  setMeta('odds:requestsRemaining', '0');
  await refreshBaseballOdds(false);
  assert.equal(getMeta('bsb_probables'), '7');
});

// ---------------------------------------------------------------------------
// 24-dic: los abridores anunciados se perdían. En 14 equipos, porque la clave llevaba el código de MLB (NYY) y se
// buscaba con el de Retrosheet (NYA); y en todos los demás en cuanto la temporada en curso entraba, porque el
// mismo lanzador quedaba en dos filas (skubt001 y mlb669373) y con dos filas no se elegía ninguna.
// ---------------------------------------------------------------------------
const { ingestMlbSeason } = await import('./mlbStatsApi.ts');
const { TEAM_NAMES } = await import('./retrosheet.ts');

type Lado = [id: number, abreviatura: string, nombre: string, lanzadorId: number, lanzador: string];
const YANKEES: Lado = [147, 'NYY', 'New York Yankees', 543037, 'Gerrit Cole'];
const RED_SOX: Lado = [111, 'BOS', 'Boston Red Sox', 678394, 'Brayan Bello'];
const TIGERS: Lado = [116, 'DET', 'Detroit Tigers', 669373, 'Tarik Skubal'];
const TWINS: Lado = [142, 'MIN', 'Minnesota Twins', 641154, 'Pablo López'];

/** Un día de MLB: la agenda de statsapi y los mismos partidos en The Odds API. */
function diaDeMlb(partidos: [Lado, Lado][], { conAbreviatura = true } = {}) {
  const lado = ([id, abbreviation, name, pid, fullName]: Lado, score?: number) => ({ score, team: { id, name, ...(conAbreviatura ? { abbreviation } : {}) }, probablePitcher: { id: pid, fullName } });
  const agenda = (estado: string, cuando: string) => ({
    dates: [{ games: partidos.map(([h, a]) => ({ gameDate: cuando, officialDate: cuando.slice(0, 10), gameNumber: 1, doubleHeader: 'N', status: { abstractGameState: estado }, teams: { home: lado(h, 5), away: lado(a, 3) } })) }],
  });
  const eventos = partidos.map(([h, a], i) => ({
    id: `dia-${i}`, sport_key: 'baseball_mlb', commence_time: kickoff, home_team: h[2], away_team: a[2],
    bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: h[2], price: 1.8 }, { name: a[2], price: 2.1 }] }] }],
  }));
  let pedida = '';
  simularFetch((url) => {
    if (url.includes('statsapi')) {
      // La temporada (con `season=`) son partidos ya jugados; los próximos días, los anunciados.
      if (url.includes('season=')) return json(200, agenda('Final', '2026-04-10T23:05:00Z'));
      pedida = url;
      return json(200, agenda('Preview', kickoff));
    }
    return url.includes('/v4/sports/?') ? json(200, SPORTS) : json(200, eventos);
  });
  return { hydrate: () => new URL(pedida).searchParams.get('hydrate') };
}
const abridores = async () => {
  getDb().exec('DELETE FROM bsb_upcoming');
  setMeta('odds:requestsRemaining', '480');
  const r = await refreshBaseballOdds(true);
  const filas = getDb().prepare('SELECT home_id, home_sp, away_id, away_sp FROM bsb_upcoming ORDER BY id').all() as Record<string, string | null>[];
  return { conLosDos: r.withStarters, filas: filas.map((f) => [f.home_id, f.home_sp, f.away_id, f.away_sp]) };
};
/** El archivo de Retrosheet: los 30 clubes y estos lanzadores (sin acentos, como los escribe). */
function archivo(lanzadores: [string, string][]): void {
  getDb().exec('DELETE FROM bsb_games; DELETE FROM bsb_teams; DELETE FROM bsb_pitchers');
  for (const [id, n] of Object.entries(TEAM_NAMES)) getDb().prepare("INSERT INTO bsb_teams (id, league, name) VALUES (?, 'mlb', ?)").run(id, n);
  for (const [id, n] of lanzadores) getDb().prepare("INSERT INTO bsb_pitchers (id, league, name) VALUES (?, 'mlb', ?)").run(id, n);
}
const CONOCIDOS: [string, string][] = [['coleg001', 'Gerrit Cole'], ['belob001', 'Brayan Bello'], ['skubt001', 'Tarik Skubal'], ['lopep002', 'Pablo Lopez']];

for (const conAbreviatura of [true, false]) {
  test(`abridores: Yankees-Red Sox y Tigers-Twins, antes y después de ingerir la temporada (${conAbreviatura ? 'con' : 'sin'} abreviatura)`, async () => {
    archivo(CONOCIDOS);
    const dia = diaDeMlb([[YANKEES, RED_SOX], [TIGERS, TWINS]], { conAbreviatura });
    const esperado = { conLosDos: 2, filas: [['NYA', 'coleg001', 'BOS', 'belob001'], ['DET', 'skubt001', 'MIN', 'lopep002']] };
    assert.deepEqual(await abridores(), esperado, 'antes de ingerir');
    assert.deepEqual(dia.hydrate()?.split(','), ['team', 'probablePitcher']);
    await ingestMlbSeason(2026);
    assert.equal((getDb().prepare("SELECT COUNT(*) AS n FROM bsb_pitchers WHERE id LIKE 'mlb%'").get() as { n: number }).n, 4, 'cada uno queda en dos filas');
    assert.deepEqual(await abridores(), esperado, 'después de ingerir');
  });
}

test('abridores: dos lanzadores distintos con el mismo nombre siguen sin adivinarse; uno que solo está en la temporada en curso, sí sale', async () => {
  archivo([['garcl005', 'Luis Garcia'], ['garcl007', 'Luis Garcia'], ['belob001', 'Brayan Bello']]);
  diaDeMlb([[[147, 'NYY', 'New York Yankees', 472610, 'Luis García'], RED_SOX], [[116, 'DET', 'Detroit Tigers', 800001, 'Novato Reciente'], TWINS]]);
  await ingestMlbSeason(2026);
  assert.deepEqual((await abridores()).filas, [['NYA', null, 'BOS', 'belob001'], ['DET', 'mlb800001', 'MIN', 'mlb641154']]);
});

test('abridores: los Athletics se llaman igual en la temporada en curso, en los anunciados y en las cuotas', async () => {
  archivo([['severl001', 'Luis Severino'], ['skubt001', 'Tarik Skubal']]);
  diaDeMlb([[[133, 'ATH', 'Athletics', 622663, 'Luis Severino'], TIGERS]]);
  const esperado = [['OAK', 'severl001', 'DET', 'skubt001']];
  assert.deepEqual((await abridores()).filas, esperado);
  await ingestMlbSeason(2026);
  assert.deepEqual((await abridores()).filas, esperado);
});

test('abridores: un partido con un equipo sin reconocer no presta sus lanzadores a otro partido sin reconocer', async () => {
  archivo(CONOCIDOS);
  // Los dos lados sin código en la agenda, y dos nombres que las cuotas tampoco saben resolver.
  diaDeMlb([[[9001, '', 'Local Desconocido', 543037, 'Gerrit Cole'], [9002, '', 'Visitante Desconocido', 678394, 'Brayan Bello']]]);
  assert.deepEqual((await abridores()).filas, [[null, null, null, null]]);
});
