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
