// La reconstrucción y el holdout (encontrado en la fase E, arreglado el 30-nov). Lo reconstruido es el
// modelo de HOY puntuado sobre partidos pasados: puntuar así una temporada reservada es justo lo que
// prohíbe experiments/holdout.ts. Lo registrado en vivo sí se puntúa (se predijo antes, sin elegir
// nada); lo reconstruido de una temporada reservada, no: se cuenta como «reservado» y no entra en
// ningún acierto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { reconstruirDesde } = await import('./reconstruct.ts');
const { getDb } = await import('../db.ts');
const { FINAL_HOLDOUT_FROM } = await import('../experiments/holdout.ts');

const db = getDb();
const ins = db.prepare(
  `INSERT INTO nhl_games (id, season, game_type, game_date, home_id, away_id, home_goals, away_goals, final_period, ingested_at)
   VALUES (?, ?, 2, ?, ?, ?, ?, ?, 'REG', '2026-01-01T00:00:00Z')`,
);
const EQUIPOS = ['AAA', 'BBB', 'CCC', 'DDD'];
// Mucha historia antes (temporadas abiertas), y luego la ventana: unos días de la última temporada
// abierta y otros de la primera reservada.
const abierta = FINAL_HOLDOUT_FROM.nhl - 1;
const reservada = FINAL_HOLDOUT_FROM.nhl;
let id = 1;
const jugar = (season: number, fecha: string) => {
  for (let i = 0; i < EQUIPOS.length; i += 2) {
    const [h, a] = id % 2 ? [EQUIPOS[i], EQUIPOS[i + 1]] : [EQUIPOS[i + 1], EQUIPOS[i]];
    ins.run(id, season, fecha, h, a, id % 3 ? 3 : 1, id % 3 ? 1 : 2);
    id++;
  }
};
// 170 días × 2 partidos: pasa el calentamiento del backtest de la NHL (300 partidos en total).
const dia0 = Date.UTC(abierta - 1, 9, 1);
for (let d = 0; d < 170; d++) jugar(abierta - 1, new Date(dia0 + d * 86_400_000).toISOString().slice(0, 10));
for (let d = 1; d <= 5; d++) jugar(abierta, `${abierta + 1}-03-0${d}`);
for (let d = 1; d <= 5; d++) jugar(reservada, `${reservada}-10-0${d}`);

test('lo reconstruido no puntúa temporadas reservadas: las cuenta aparte', () => {
  const r = reconstruirDesde(`${abierta + 1}0101`);
  const nhl = r.partidos.filter((p) => p.deporte === 'NHL');
  assert.ok(nhl.length > 0, 'la temporada abierta sí se reconstruye');
  assert.ok(nhl.every((p) => p.fecha < `${reservada}1001`), 'ningún partido de la temporada reservada');
  assert.equal(r.reservadas.NHL, 10, 'los 10 partidos reservados de la ventana, contados');
});

test('«¿Acertó?» no enseña aciertos reconstruidos de una temporada reservada, y dice cuántos se dejan fuera', async () => {
  const { historialReciente } = await import('../today.ts');
  const h = historialReciente(new Date(`${reservada}-10-06T12:00:00Z`), 7, 'UTC');
  assert.equal(h.resultados.filter((x) => x.deporte === 'NHL' && x.origen === 'reconstruida').length, 0);
  assert.equal(h.porDeporte.NHL, undefined, 'ningún porcentaje de acierto de la NHL sale de la reserva');
  assert.equal(h.reservadas, 10);
});
