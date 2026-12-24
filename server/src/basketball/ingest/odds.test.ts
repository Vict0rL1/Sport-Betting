// 4-dic: lo mismo que en el fútbol (football/ingest/odds.test.ts). Una pasada que no consigue precios
// porque la app se frenó por presupuesto o porque el proveedor no contestó ya no cambia los partidos
// reales por los de demostración; solo se renuevan las ligas que contestaron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../../test/setup.ts';

const { refreshBasketballOdds } = await import('./odds.ts');
const { getDb, setMeta, getMeta } = await import('../../db.ts');
const { readOddsReason } = await import('../../oddsReason.ts');

const cabeceras = { 'x-requests-remaining': '480', 'x-requests-used': '20', 'content-type': 'application/json' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cabeceras });
const SPORTS = [
  { key: 'basketball_nba', group: 'Basketball', title: 'NBA', active: true, has_outrights: false },
  { key: 'basketball_euroleague', group: 'Basketball', title: 'Euroleague', active: true, has_outrights: false },
];
const kickoff = new Date(Date.now() + 2 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const evento = (id: string, key: string, home: string, away: string) => ({
  id, sport_key: key, commence_time: kickoff, home_team: home, away_team: away,
  bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: home, price: 1.8 }, { name: away, price: 2.1 }] }] }],
});
const NBA = evento('nba-1', 'basketball_nba', 'Local Sintético', 'Visitante Sintético');
const EURO = evento('euro-1', 'basketball_euroleague', 'Otro Local Sintético', 'Otro Visitante Sintético');

function api(porLiga: Record<string, () => Response>) {
  simularFetch((url) => {
    if (url.includes('/v4/sports/?')) return json(200, SPORTS);
    const key = /\/sports\/([^/]+)\/odds/.exec(url)?.[1] ?? '';
    const h = porLiga[key];
    if (!h) throw new Error(`petición inesperada: ${url}`);
    return h();
  });
}
const filas = () => getDb().prepare('SELECT id, league, source FROM bb_upcoming WHERE commence_time >= ? ORDER BY id').all(new Date().toISOString()) as { id: string; league: string; source: string }[];

async function partiendoDeReales() {
  getDb().exec('DELETE FROM bb_upcoming');
  setMeta('odds:requestsRemaining', '480');
  api({ basketball_nba: () => json(200, [NBA]), basketball_euroleague: () => json(200, [EURO]) });
  const r = await refreshBasketballOdds(true);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['euro-1', 'live'], ['nba-1', 'live']]);
}

test('baloncesto: una pasada frenada por el presupuesto conserva los partidos reales', async () => {
  await partiendoDeReales();
  const antes = getMeta('bb_odds_refreshed_at');
  setMeta('odds:requestsRemaining', '0');
  api({ basketball_nba: () => json(200, [NBA]), basketball_euroleague: () => json(200, [EURO]) });
  const r = await refreshBasketballOdds(false);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['euro-1', 'live'], ['nba-1', 'live']]);
  assert.deepEqual([...(r.conservadas ?? [])].sort(), ['euroleague', 'nba']);
  assert.equal(readOddsReason('bb_').reason, 'presupuesto', 'la causa sobrevive');
  assert.equal(getMeta('bb_odds_refreshed_at'), antes, 'no se renovó nada');
});

test('baloncesto a medias: la NBA se renueva y la Euroliga, que no contestó, se queda', async () => {
  await partiendoDeReales();
  const nuevo = evento('nba-2', 'basketball_nba', 'Tercer Local Sintético', 'Tercer Visitante Sintético');
  api({ basketball_nba: () => json(200, [nuevo]), basketball_euroleague: () => json(500, { message: 'error interno' }) });
  const r = await refreshBasketballOdds(true);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.league]), [['euro-1', 'euroleague'], ['nba-2', 'nba']]);
});
