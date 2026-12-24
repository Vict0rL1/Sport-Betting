// Revisión de data-guardian (24-dic): un próximo partido con un id de equipo que la liga ya no tiene se calculaba
// con 1500 contra 1500, y esa «predicción» entraba en el libro mayor, que no se corrige.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { getDb } = await import('../db.ts');
const { buildApp } = await import('../app.ts');
const { configAuth } = await import('../auth/mode.ts');
const { LimiteDeIntentos } = await import('../auth/rateLimit.ts');

test('un partido con un equipo que la liga no tiene enseña el mercado, no una predicción, y no se registra', async () => {
  const db = getDb();
  const hoy = new Date().toISOString();
  db.exec("INSERT INTO bb_teams (id, league, name) VALUES ('a', 'nba', 'A'), ('b', 'nba', 'B')");
  const meter = db.prepare(
    "INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, home_odds, away_odds, books, source, updated_at) VALUES (?, 'nba', ?, 'A', 'B', ?, ?, 1.8, 2.1, 5, 'live', ?)",
  );
  const manana = new Date(Date.now() + 86_400_000).toISOString();
  meter.run('conocido', manana, 'a', 'b', hoy);
  meter.run('desconocido', manana, 'a', 'ciudad-b', hoy);
  const e: NodeJS.ProcessEnv = {};
  const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
  try {
    const pedir = async (id: string) => (await app.inject({ url: `/api/basketball/games/${id}` })).json() as { prediction: unknown };
    assert.ok((await pedir('conocido')).prediction, 'el control sí la tiene');
    assert.equal((await pedir('desconocido')).prediction, null);
    const claves = db.prepare('SELECT home_id || away_id AS k FROM bb_prediction_log').all().map((x) => x.k);
    assert.deepEqual(claves, ['ab']);
  } finally {
    await app.close();
  }
});
