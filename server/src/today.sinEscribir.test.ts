// «¿Acertó?» y «Hoy» son lecturas: no escriben en la base (la propuesta 5 del 30-nov). Antes, cada
// petición rellenaba `shown_*` de las filas antiguas del fútbol y la NFL con un UPDATE; ahora eso lo
// hacen el arranque y el ciclo de resultados (resolveFootballPredictions / resolveNflPredictions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './test/setup.ts';

test('leer «¿Acertó?» y «Hoy» no escribe las probabilidades mostradas de las filas antiguas', async () => {
  const { getDb } = await import('./db.ts');
  const { historialReciente, partidosDeHoy } = await import('./today.ts');
  const db = getDb();
  const ahora = new Date();
  const h = (x: number) => new Date(ahora.getTime() + x * 3_600_000).toISOString();
  db.prepare(
    `INSERT INTO fb_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name,
       prob_home, prob_draw, prob_away, predicted_at, home_goals, away_goals, resolved_at)
     VALUES ('antigua-fb', 'epl', ?, 'a', 'b', 'Local', 'Visitante', 0.5, 0.3, 0.2, ?, 1, 0, ?)`,
  ).run(h(-20), h(-26), h(-1));
  db.prepare(
    `INSERT INTO naf_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name,
       prob_home, predicted_at, home_points, away_points)
     VALUES ('antigua-nfl', 'nfl', ?, 'c', 'd', 'Local NFL', 'Visitante NFL', 0.6, ?, 21, 17)`,
  ).run(h(-20), h(-26));
  historialReciente(ahora, 7, 'UTC');
  partidosDeHoy(ahora);
  const fb = db.prepare("SELECT shown_home FROM fb_prediction_log WHERE match_key = 'antigua-fb'").get() as { shown_home: number | null };
  const nfl = db.prepare("SELECT shown_home FROM naf_prediction_log WHERE match_key = 'antigua-nfl'").get() as { shown_home: number | null };
  assert.equal(fb.shown_home, null, 'una lectura no rellena shown_* del fútbol');
  assert.equal(nfl.shown_home, null, 'ni de la NFL');
});
