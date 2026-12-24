// 24-dic: una pasada en la que ESPN no contestó se daba por buena: ningún aviso en ingestion_runs y la
// pestaña decía «actualizado ahora» de datos de hace días. El script de verdad, con la red cortada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../../test/setup.ts';

const { getDb, getMeta, setMeta } = await import('../../db.ts');

test('si ninguna liga se renueva: los partidos siguen, queda dicho en ingestion_runs y la fecha de actualización no se mueve', async () => {
  const db = getDb();
  db.prepare("INSERT INTO bb_teams (id, league, name) VALUES ('fuertes', 'nba', 'Fuertes'), ('flojos', 'nba', 'Flojos')").run();
  db.prepare("INSERT INTO bb_games (league, season, game_date, home_id, away_id, home_pts, away_pts) VALUES ('nba', 2026, '20260110', 'fuertes', 'flojos', 110, 95)").run();
  setMeta('bb_updated_at', '2026-12-01T00:00:00.000Z');
  simularFetch(() => new Response('bloqueado', { status: 403 }));

  process.argv = [process.argv[0], 'updateData.ts', '--skip-odds'];
  await import('./updateData.ts');
  const fila = () => db.prepare("SELECT status, detail, finished_at FROM ingestion_runs WHERE source = 'update-data:bb'").get() as { status: string; detail: string | null; finished_at: string | null };
  for (let i = 0; i < 200 && !fila().finished_at; i++) await new Promise((r) => setTimeout(r, 25));

  assert.equal(fila().status, 'ok');
  assert.match(fila().detail ?? '', /sin renovar: nba, wnba, ncaab, ncaaw/);
  assert.equal(getMeta('bb_updated_at'), '2026-12-01T00:00:00.000Z');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM bb_games').get() as { n: number }).n, 1);
});
