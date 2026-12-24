// EL FALLO (24-dic): abrir Diagnóstico calculaba la evaluación de la NHL (7,5 s con la base publicada) y la
// de la UFC (2,8 s) en el hilo del servidor. Es uno solo: mientras tanto no contestaba nada, ni /healthz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import '../test/setup.ts';

const { buildApp } = await import('../app.ts');
const { configAuth } = await import('../auth/mode.ts');
const { LimiteDeIntentos } = await import('../auth/rateLimit.ts');
const { getDb } = await import('../db.ts');
const { fichaBacktestNhl } = await import('../nhl/fichaBacktest.ts');
const { backtestAparte } = await import('./backtestAparte.ts');

const EQ = ['TOR', 'BOS', 'NYR', 'MTL', 'CHI', 'DET', 'VAN', 'CGY'];
function sembrar(n: number) {
  const ins = getDb().prepare(
    "INSERT INTO nhl_games (id, season, game_type, game_date, home_id, away_id, home_goals, away_goals, fuente, ingested_at) VALUES (?, ?, 2, ?, ?, ?, ?, ?, 'test', '2026-01-01T00:00:00Z')",
  );
  getDb().exec('BEGIN');
  for (let i = 0; i < n; i++) {
    const season = 2010 + Math.floor((i * 12) / n);
    const dia = new Date(Date.UTC(season, 9, 5) + ((i * 7) % 180) * 86_400_000).toISOString().slice(0, 10);
    ins.run(i + 1, season, dia, EQ[i % 8], EQ[(i + 1 + (i % 7)) % 8], 1 + (i % 5), i % 3 === 0 ? 0 : (i * 3) % 7 === 1 + (i % 5) ? 7 : (i * 3) % 7);
  }
  getDb().exec('COMMIT');
}

test('la evaluación se calcula en otro hilo: el servidor sigue contestando, y el resultado es el mismo', async () => {
  sembrar(6000);
  const aqui = performance.now();
  const directo = JSON.parse(JSON.stringify(fichaBacktestNhl()));
  const enElHilo = performance.now() - aqui;

  const e = { NODE_ENV: 'test', AUTH_MODE: 'disabled' } as NodeJS.ProcessEnv;
  const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
  await app.ready();
  const retraso = monitorEventLoopDelay({ resolution: 5 });
  retraso.enable();
  const [a, b] = await Promise.all([app.inject({ url: '/api/nhl/backtest' }), app.inject({ url: '/api/nhl/backtest' })]);
  retraso.disable();
  const parado = retraso.max / 1e6;
  assert.equal(a.statusCode, 200);
  assert.deepEqual(a.json(), directo);
  assert.deepEqual(b.json(), directo, 'dos a la vez comparten el mismo cálculo');
  assert.ok(parado < enElHilo / 2, `el servidor estuvo parado ${Math.round(parado)} ms (en su hilo son ${Math.round(enElHilo)} ms)`);

  const t = performance.now();
  await app.inject({ url: '/api/nhl/backtest' });
  assert.ok(performance.now() - t < 100, 'la segunda vez sale de la memoria');
  await app.close();
});

test('si el otro hilo no puede arrancar, se calcula aquí: más lento, nunca sin respuesta', async () => {
  const r = await backtestAparte('nhl', { hilo: new URL('./no-existe.ts', import.meta.url), sinMemoria: true });
  assert.deepEqual(JSON.parse(JSON.stringify(r)), JSON.parse(JSON.stringify(fichaBacktestNhl())));
});
