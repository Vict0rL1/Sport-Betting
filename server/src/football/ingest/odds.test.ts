// La ingesta de fútbol de punta a punta, con The Odds API simulada: listado de ligas,
// una petición por liga, filas en fb_upcoming y la causa que se guarda para la pantalla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../../test/setup.ts';

const { refreshFootballOdds } = await import('./odds.ts');
const { readOddsReason, readKeyOutcomes } = await import('../../oddsReason.ts');
const { getDb } = await import('../../db.ts');

const cabeceras = { 'x-requests-remaining': '480', 'x-requests-used': '20', 'content-type': 'application/json' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cabeceras });

const SPORTS = [
  { key: 'soccer_epl', group: 'Soccer', title: 'EPL', active: true, has_outrights: false },
  { key: 'soccer_spain_la_liga', group: 'Soccer', title: 'La Liga', active: true, has_outrights: false },
];
// En el futuro para que la ventana de «hoy» no lo esconda.
const kickoff = new Date(Date.now() + 3 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const EVENTO = {
  id: 'epl-1',
  sport_key: 'soccer_epl',
  commence_time: kickoff,
  home_team: 'Arsenal',
  away_team: 'Chelsea',
  bookmakers: [
    {
      key: 'pinnacle',
      title: 'Pinnacle',
      markets: [{ key: 'h2h', outcomes: [{ name: 'Arsenal', price: 2.0 }, { name: 'Draw', price: 3.4 }, { name: 'Chelsea', price: 3.8 }] }],
    },
  ],
};

function api(porLiga: Record<string, () => Response>) {
  simularFetch((url) => {
    if (url.includes('/v4/sports/?')) return json(200, SPORTS);
    const key = /\/sports\/([^/]+)\/odds/.exec(url)?.[1] ?? '';
    const h = porLiga[key];
    if (!h) throw new Error(`petición inesperada: ${url}`);
    return h();
  });
}

test('EL FALLO QUE VISTE: 401 en una liga + otra vacía ya no se leen como «no hay partidos» a secas', async () => {
  api({
    soccer_epl: () => json(401, { message: 'API key is not valid', error_code: 'INVALID_KEY' }),
    soccer_spain_la_liga: () => json(200, []),
  });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'fixture', 'sin precios no puede marcarse como cuotas reales');
  const { reason, detail } = readOddsReason('fb_');
  assert.equal(reason, 'sin_eventos');
  assert.match(detail, /soccer_epl: .*401/, 'el 401 de la Premier tiene que llegar a la pantalla');
  const os = readKeyOutcomes('fb_');
  assert.deepEqual(
    os.map((o) => [o.key, o.ok, o.status, o.kind]),
    [
      ['soccer_epl', false, 401, 'clave_invalida'],
      ['soccer_spain_la_liga', true, 200, null],
    ],
  );
});

test('con precio: filas live con las tres cuotas, y sin causa guardada', async () => {
  api({ soccer_epl: () => json(200, [EVENTO]), soccer_spain_la_liga: () => json(200, []) });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'live');
  const fila = getDb().prepare("SELECT * FROM fb_upcoming WHERE id = 'epl-1'").get() as Record<string, unknown>;
  assert.equal(fila.source, 'live');
  assert.equal(fila.odds_home, 2.0);
  assert.equal(fila.odds_draw, 3.4);
  assert.equal(fila.odds_away, 3.8);
  assert.equal(readOddsReason('fb_').reason, null);
});

test('T01: un partido cuyos dos lados son el mismo club (alias contra alias) no entra en fb_upcoming', async () => {
  const db = getDb();
  const ahora = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO fb_teams (league, id, name) VALUES ('laliga', 'atletico-madrid', 'Atlético Madrid')").run();
  db.prepare("INSERT OR REPLACE INTO fb_team_aliases (league, alias, team_id, fuente, season, updated_at) VALUES ('laliga', 'Ath Madrid', 'atletico-madrid', 'football-data', 2026, ?)").run(ahora);
  const mismo = {
    ...EVENTO,
    id: 'liga-alias',
    sport_key: 'soccer_spain_la_liga',
    home_team: 'Atlético Madrid',
    away_team: 'Ath Madrid',
    bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Atlético Madrid', price: 2.0 }, { name: 'Draw', price: 3.4 }, { name: 'Ath Madrid', price: 3.8 }] }] }],
  };
  api({ soccer_epl: () => json(200, [EVENTO]), soccer_spain_la_liga: () => json(200, [mismo]) });
  const r = await refreshFootballOdds(true);
  assert.equal(r.cuarentena, 1, 'se cuenta para Diagnóstico');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fb_upcoming WHERE id = 'liga-alias'").get()!.n, 0);
  // El otro partido de la misma pasada entra con normalidad.
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM fb_upcoming WHERE id = 'epl-1'").get()!.n, 1);
});

test('eventos SIN casas en la región no cuentan como cuotas reales', async () => {
  api({
    soccer_epl: () => json(200, [{ ...EVENTO, id: 'epl-2', bookmakers: [] }]),
    soccer_spain_la_liga: () => json(200, []),
  });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'fixture');
  const { reason, detail } = readOddsReason('fb_');
  assert.equal(reason, 'sin_eventos');
  assert.match(detail, /soccer_epl=1 eventos \(0 con precio, 0 casas\)/);
});

// ---------------------------------------------------------------------------
// 4-dic: el propietario veía partidos de demostración en el fútbol con la clave bien puesta. Una pasada
// que NO consigue precios porque la app se frenó sola (presupuesto) o porque el proveedor no contestó
// borraba los partidos reales que ya había y ponía los de demostración. No haber preguntado no es saber
// que ya no hay partidos: lo real se queda, y solo las ligas que contestaron se renuevan.
// ---------------------------------------------------------------------------
const { setMeta } = await import('../../db.ts');
const EVENTO_LIGA = {
  ...EVENTO,
  id: 'laliga-1',
  sport_key: 'soccer_spain_la_liga',
  home_team: 'Real Betis',
  away_team: 'Sevilla',
  bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Real Betis', price: 2.1 }, { name: 'Draw', price: 3.3 }, { name: 'Sevilla', price: 3.5 }] }] }],
};
const filas = () => getDb().prepare('SELECT id, league, source FROM fb_upcoming WHERE commence_time >= ? ORDER BY id').all(new Date().toISOString()) as { id: string; league: string; source: string }[];

async function partiendoDeReales() {
  getDb().exec('DELETE FROM fb_upcoming');
  setMeta('odds:requestsRemaining', '480');
  api({ soccer_epl: () => json(200, [EVENTO]), soccer_spain_la_liga: () => json(200, [EVENTO_LIGA]) });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['epl-1', 'live'], ['laliga-1', 'live']]);
}

test('una pasada frenada por el presupuesto no cambia los partidos reales por los de demostración', async () => {
  await partiendoDeReales();
  const antes = getDb().prepare("SELECT value FROM meta WHERE key = 'fb_odds_refreshed_at'").get() as { value: string };
  setMeta('odds:requestsRemaining', '0'); // el refresco automático se frena antes de gastar
  api({ soccer_epl: () => json(200, [EVENTO]), soccer_spain_la_liga: () => json(200, [EVENTO_LIGA]) });
  const r = await refreshFootballOdds(false);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['epl-1', 'live'], ['laliga-1', 'live']], 'los reales se quedan, sin demostración');
  const despues = getDb().prepare("SELECT value FROM meta WHERE key = 'fb_odds_refreshed_at'").get() as { value: string };
  assert.equal(despues.value, antes.value, 'no se renovó nada: la hora del último refresco no se mueve');
  // data-guardian (4-dic): la causa sobrevive (lo real se quedó, pero no se renovó), y una pasada que no
  // escribió nada no deja una muestra de latencia de ingesta casi cero.
  assert.equal(readOddsReason('fb_').reason, 'presupuesto');
  const muestras = () => (getDb().prepare("SELECT COUNT(*) AS n FROM latency_samples WHERE stage = 'ingesta' AND sport = 'football'").get() as { n: number }).n;
  const n0 = muestras();
  await refreshFootballOdds(false);
  assert.equal(muestras(), n0);
});

// data-guardian (4-dic): una liga quitada de la configuración no está ni entre las renovadas ni entre las
// no ofrecidas, y se «conservaba» para siempre: sus partidos se seguían prediciendo y registrando.
test('los partidos de una liga que ya no está en la configuración se van en la siguiente pasada buena', async () => {
  await partiendoDeReales();
  getDb().prepare(
    `INSERT INTO fb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, odds_home, odds_draw, odds_away, books, source, updated_at)
     VALUES ('retirada-1', 'liga_retirada', ?, 'Club A', 'Club B', NULL, NULL, 2, 3, 4, 3, 'live', ?)`,
  ).run(kickoff, new Date().toISOString());
  api({ soccer_epl: () => json(200, [EVENTO]), soccer_spain_la_liga: () => json(200, [EVENTO_LIGA]) });
  const r = await refreshFootballOdds(true);
  assert.deepEqual(r.conservadas, []);
  assert.deepEqual(filas().map((f) => f.id), ['epl-1', 'laliga-1']);
});

test('si el proveedor no contesta, tampoco: los partidos reales se quedan', async () => {
  await partiendoDeReales();
  simularFetch((url) => {
    if (url.includes('/v4/sports/?')) return json(200, SPORTS);
    throw new Error('getaddrinfo ENOTFOUND api.the-odds-api.com');
  });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => f.id), ['epl-1', 'laliga-1']);
});

test('a medias: la liga que contestó se renueva y la que no, conserva sus partidos reales', async () => {
  await partiendoDeReales();
  const nuevo = { ...EVENTO, id: 'epl-2', home_team: 'Liverpool', away_team: 'Everton', bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Liverpool', price: 1.5 }, { name: 'Draw', price: 4.2 }, { name: 'Everton', price: 6.0 }] }] }] };
  api({ soccer_epl: () => json(200, [nuevo]), soccer_spain_la_liga: () => json(500, { message: 'error interno' }) });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.league, f.source]), [['epl-2', 'epl', 'live'], ['laliga-1', 'laliga', 'live']], 'la EPL renovada (epl-1 ya no se ofrece) y LaLiga intacta');
});

test('sin partidos reales que conservar, como antes: demostración, y al llegar los reales se van', async () => {
  getDb().exec('DELETE FROM fb_upcoming');
  setMeta('odds:requestsRemaining', '480');
  simularFetch((url) => {
    if (url.includes('/v4/sports/?')) return json(200, SPORTS);
    throw new Error('getaddrinfo ENOTFOUND api.the-odds-api.com');
  });
  const r = await refreshFootballOdds(true);
  assert.equal(r.source, 'fixture');
  assert.ok(filas().every((f) => f.source === 'fixture'), 'solo demostración (el generador necesita clubes; aquí puede no haber filas)');
  // Una fila de demostración a mano, para ver que se va cuando llegan los reales.
  getDb().prepare(
    `INSERT INTO fb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, odds_home, odds_draw, odds_away, books, source, updated_at)
     VALUES ('demo-1', 'laliga', ?, 'Demo A', 'Demo B', NULL, NULL, 2, 3, 4, 0, 'fixture', ?)`,
  ).run(kickoff, new Date().toISOString());
  api({ soccer_epl: () => json(200, [EVENTO]), soccer_spain_la_liga: () => json(200, []) });
  const r2 = await refreshFootballOdds(true);
  assert.equal(r2.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['epl-1', 'live']], 'ni una fila de demostración junto a las reales');
});
