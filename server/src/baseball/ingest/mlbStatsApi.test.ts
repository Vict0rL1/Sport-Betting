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
