// Anterior, encontrado en la revisión de la fase E: «¿Acertó?» (historialReciente) armaba la
// probabilidad del visitante del fútbol como 1 − local − empate. Una publicación cuyas tres
// probabilidades guardadas no suman 1 se puntuaba allí, mientras la evaluación en vivo (live.ts,
// desde la fase E) la excluye como `publicacion-invalida`. Las dos pantallas daban otra cuenta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './test/setup.ts';

test('«¿Acertó?» lee el visitante guardado: una publicación de fútbol que no suma 1 se excluye, como en vivo', async () => {
  const { getDb } = await import('./db.ts');
  const { historialReciente } = await import('./today.ts');
  const ahora = new Date();
  const inicio = new Date(ahora.getTime() - 20 * 3_600_000).toISOString();
  const publicada = new Date(ahora.getTime() - 26 * 3_600_000).toISOString();
  const ins = getDb().prepare(
    `INSERT INTO fb_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name,
       prob_home, prob_draw, prob_away, shown_home, shown_draw, shown_away, predicted_at, home_goals, away_goals, resolved_at, model_version)
     VALUES (?, 'esp', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, 'fb-v2')`,
  );
  // Suma 1,2: 0,6 + 0,3 + 0,3. Antes se puntuaba como 0,6 / 0,3 / 0,1.
  ins.run('suma-uno-dos', inicio, 'a', 'b', 'Local Suma', 'Visitante Suma', 0.6, 0.3, 0.3, 0.6, 0.3, 0.3, publicada, ahora.toISOString());
  // Bien formada (cinco decimales, 0,99999): sigue puntuándose.
  ins.run('bien-formada', inicio, 'c', 'd', 'Local Bien', 'Visitante Bien', 0.5, 0.3, 0.19999, 0.5, 0.3, 0.19999, publicada, ahora.toISOString());
  const h = historialReciente(ahora, 7, 'Europe/Madrid');
  assert.equal(h.resultados.find((r) => r.casa === 'Local Suma'), undefined, 'la que no suma 1 no se puntúa');
  assert.ok(h.resultados.find((r) => r.casa === 'Local Bien'), 'la bien formada sí');
  assert.ok(h.evaluacion.excluidas >= 1);
});
