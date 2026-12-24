// Revisión del 24-dic (quant): el CLV se medía contra precios anteriores a la señal o de otro partido de la
// serie, el ROI del banco contaba como arriesgado lo devuelto, y el beneficio perdía céntimos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { getDb } = await import('../db.ts');
const { captureSignalClosing } = await import('./signals.ts');
const { resumen, settle } = await import('./bankroll.ts');
const { resumenDe } = await import('../estrategias/index.ts');
const { clvDeApuesta } = await import('../bets/clv.ts');
const { createBet } = await import('../bets.ts');
const { resultadoExacto } = await import('../dinero.ts');
const db = getDb();

function precio(evento: string, local: string, fuera: string, inicio: string, visto: string, cuota: number) {
  db.prepare(
    `INSERT INTO odds_snapshots (event_id, sport, league, market, selection, bookmaker, odds_decimal, line, home_team, away_team, commence_time, observed_at, source, is_live)
     VALUES (?, 'baseball', 'baseball_mlb', 'h2h', ?, 'a', ?, NULL, ?, ?, ?, ?, 'test', 0)`,
  ).run(evento, local, cuota, local, fuera, inicio, visto);
  db.prepare("INSERT INTO odds_event_observations (event_id, sport, league, markets, commence_time, observed_at, bookmakers) VALUES (?, 'baseball', 'baseball_mlb', 'h2h', ?, ?, 1)").run(evento, inicio, visto);
}

test('CLV de las señales: un cierre anterior a la señal no es un cierre', () => {
  precio('s1', 'Boston', 'Tampa', '2026-06-10T23:00:00Z', '2026-06-09T12:00:00Z', 2.1);
  const alta = db.prepare(
    `INSERT INTO edge_signals (created_at, sport, league, event_id, provider_event_id, market, selection, provider_selection, model_probability_raw, model_probability_calibrated,
       market_probability_no_vig, odds, edge, decision, commence_time, prediction_timestamp)
     VALUES (?, 'baseball', 'mlb', ?, 's1', 'h2h', 'Boston', 'Boston', 0.6, 0.6, 0.5, 2.1, 0.1, 'rechazada', '2026-06-10T23:00:00Z', ?)`,
  );
  alta.run('2026-06-10T18:00:00Z', 'e1', '2026-06-10T18:00:00Z');
  captureSignalClosing(new Date('2026-06-11T04:00:00Z'));
  const de = () => ({ ...(db.prepare("SELECT closing_odds AS c, clv FROM edge_signals WHERE event_id = 'e1'").get() as object) });
  assert.deepEqual(de(), { c: null, clv: null });
  precio('s1', 'Boston', 'Tampa', '2026-06-10T23:00:00Z', '2026-06-10T22:00:00Z', 1.9);
  captureSignalClosing(new Date('2026-06-11T04:00:00Z'));
  assert.equal((de() as { c: number }).c, 1.9, 'con un precio posterior, sí');
});

test('CLV propio en una serie: el partido de su hora, y solo si hay un precio posterior a la apuesta', () => {
  precio('g1', 'Los Angeles Dodgers', 'San Diego Padres', '2026-06-20T02:10:00Z', '2026-06-20T01:00:00Z', 1.6);
  precio('g2', 'Los Angeles Dodgers', 'San Diego Padres', '2026-06-21T02:10:00Z', '2026-06-21T01:00:00Z', 1.8);
  const alta = (commence_time: string | null) =>
    createBet({ sport: 'baseball', event: 'San Diego Padres @ Los Angeles Dodgers', market: 'moneyline', selection: 'Los Angeles Dodgers', odds: 1.9, stake: 10, placed_on: '2026-06-19', ...(commence_time ? { commence_time } : {}) } as never);
  const despues = new Date('2026-06-22T12:00:00Z');
  const creada = (b: ReturnType<typeof alta>, c: string) => ({ ...b, created_at: c });
  const segunda = clvDeApuesta(creada(alta('2026-06-21T02:10:00Z'), '2026-06-19T15:00:00Z'), despues);
  assert.equal(segunda.eventId, 'g2');
  assert.equal(segunda.cierre, 1.8);
  assert.match(clvDeApuesta(creada(alta(null), '2026-06-19T15:00:00Z'), despues).motivo ?? '', /más de un partido/);
  assert.match(clvDeApuesta(creada(alta('2026-06-21T02:10:00Z'), '2026-06-19T15:00:00Z'), new Date('2026-06-20T12:00:00Z')).motivo ?? '', /no ha empezado/);
  assert.match(clvDeApuesta(creada(alta('2026-06-21T02:10:00Z'), '2026-06-21T01:30:00Z'), despues).motivo ?? '', /posterior/);
});

test('ROI: lo devuelto no se arriesgó, y el banco y la comparación de estrategias dan el mismo', () => {
  const ins = db.prepare(
    `INSERT INTO paper_bets (placed_at, sport, match_key, event_id, label, selection, p_model, p_market, odds, stake, bankroll_at, commence_time)
     VALUES ('2026-10-01T00:00:00Z', 'nfl', ?, ?, 'x', 'Local', 0.6, 0.5, ?, ?, 1000, '2026-10-04T17:00:00Z')`,
  );
  const log = db.prepare(
    `INSERT INTO naf_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at, home_points, away_points, resolved_at)
     VALUES (?, 'nfl', '2026-10-04T17:00:00Z', ?, 'v', 'Local', 'Visita', 0.5, 'high', '2026-10-01T00:00:00Z', ?, ?, '2026-10-05T00:00:00Z')`,
  );
  for (const [k, cuota, importe, h, a] of [['gana', 2, 20, 24, 17], ['empata', 2, 20, 20, 20], ['centimo', 2.3, 0.15, 10, 3]] as const) {
    ins.run(k, `ev-${k}`, cuota, importe);
    log.run(k, `l-${k}`, h, a);
  }
  settle(new Date('2026-10-05T12:00:00Z'));
  const filas = db.prepare('SELECT match_key, status, stake, profit, settled_at, clv FROM paper_bets').all() as { match_key: string; status: string; stake: number; profit: number; settled_at: string; clv: null }[];
  assert.equal(filas.find((f) => f.match_key === 'centimo')!.profit, resultadoExacto(0.15, 2.3, 'won')!.neto, 'al céntimo, como las apuestas propias');
  const r = resumen();
  assert.equal(r.arriesgado, 20.15);
  assert.equal(r.roi, resumenDe(filas).roi);
});
