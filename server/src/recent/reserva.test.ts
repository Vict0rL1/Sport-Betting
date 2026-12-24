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

// Revisión de quant-reviewer (30-nov), medio: el cierre del fútbol y la NFL no tenía test.
test('fútbol 2026 y NFL 2024 en la ventana: se cuentan como reservados, ninguno se reconstruye', () => {
  const eq = ['a', 'b', 'c', 'd', 'e', 'f'];
  const insF = db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES ('liga_reserva', ?, ?, ?, ?, ?, ?, ?)");
  let s = 7;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let t = FINAL_HOLDOUT_FROM.football - 3; t <= FINAL_HOLDOUT_FROM.football; t++) {
    let d = 0;
    for (const h of eq) for (const a of eq) {
      if (h === a) continue;
      d++;
      const f = `${t}${String(1 + Math.floor(d / 28)).padStart(2, '0')}${String(1 + (d % 28)).padStart(2, '0')}`;
      const hg = Math.floor(rnd() * 4);
      const ag = Math.floor(rnd() * 3);
      insF.run(t, f, h, a, hg, ag, hg > ag ? 'H' : hg === ag ? 'D' : 'A');
    }
  }
  const insN = db.prepare("INSERT INTO naf_games (league, season, week, game_date, home_id, away_id, home_points, away_points, neutral, playoff) VALUES ('nfl', ?, ?, ?, ?, ?, ?, ?, 0, 0)");
  let n = 0;
  for (let season = FINAL_HOLDOUT_FROM.nfl - 3; season <= FINAL_HOLDOUT_FROM.nfl; season++) for (let w = 1; w <= 12; w++) {
    const f = `${season}${String(9 + Math.floor((w - 1) / 4)).padStart(2, '0')}${String(1 + ((w - 1) % 4) * 7).padStart(2, '0')}`;
    insN.run(season, w, f, w % 2 ? 'AAA' : 'CCC', w % 2 ? 'BBB' : 'DDD', 20 + (n % 7), 17 + (n % 5));
    n++;
  }
  const r = reconstruirDesde(`${FINAL_HOLDOUT_FROM.nfl}0101`);
  assert.equal(r.partidos.filter((p) => p.deporte === 'Fútbol' && p.liga === 'liga_reserva' && p.fecha >= `${FINAL_HOLDOUT_FROM.football}0101`).length, 0);
  assert.equal(r.partidos.filter((p) => p.deporte === 'NFL' && p.fecha >= `${FINAL_HOLDOUT_FROM.nfl}0901`).length, 0);
  assert.equal(r.reservadas['Fútbol'], 30);
  assert.equal(r.reservadas.NFL, 12);
});

// Revisión de quant-reviewer (30-nov), bajo: un partido reservado que SÍ se registró en vivo se
// puntúa «en vivo»; no es uno «que se deja fuera».
test('un partido reservado registrado en vivo cuenta en vivo y no también como reservado', async () => {
  const { historialReciente } = await import('../today.ts');
  const g = db.prepare(`SELECT id, home_id, away_id, home_goals, away_goals FROM nhl_games WHERE game_date = '${reservada}-10-03' ORDER BY id LIMIT 1`).get() as { id: number; home_id: string; away_id: string; home_goals: number; away_goals: number };
  db.prepare(
    `INSERT INTO nhl_prediction_log (match_key, league, commence_time, season, home_id, away_id, home_name, away_name, prob_home, predicted_at, home_goals, away_goals, game_id, resolved_at)
     VALUES ('vivo-reserva', 'nhl', ?, ?, ?, ?, 'Casa', 'Fuera', 0.6, ?, ?, ?, ?, ?)`,
  ).run(`${reservada}-10-03T23:00:00Z`, reservada, g.home_id, g.away_id, `${reservada}-10-03T10:00:00Z`, g.home_goals, g.away_goals, g.id, `${reservada}-10-04T05:00:00Z`);
  const h = historialReciente(new Date(`${reservada}-10-06T12:00:00Z`), 7, 'UTC');
  assert.equal(h.resultados.filter((x) => x.deporte === 'NHL' && x.origen === 'en vivo').length, 1);
  assert.equal(h.reservadas, 9, 'antes, 10');
});
