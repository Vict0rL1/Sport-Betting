// Revisión de quant-reviewer de los diferidos (25-nov): el visitante del fútbol se armaba como
// 1 − local − empate en otros tres sitios además de «¿Acertó?». Una publicación que no suma 1 daba
// allí otra cifra que la tarjeta y el banco de papel (que leen la guardada), y se puntuaba en la ficha
// aunque la evaluación en vivo la excluye. Y la consulta de los pendientes, contra una base de verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './test/setup.ts';

const { getDb } = await import('./db.ts');
const db = getDb();
const ahora = new Date();
const h = (x: number) => new Date(ahora.getTime() + x * 3_600_000).toISOString();

const logFb = db.prepare(
  `INSERT INTO fb_prediction_log (match_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name,
     prob_home, prob_draw, prob_away, reliability, predicted_at, home_goals, away_goals, resolved_at, model_version)
   VALUES (?, 'epl', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'medium', ?, ?, ?, ?, 'fb-v2')`,
);
const upFb = db.prepare(
  `INSERT INTO fb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, odds_home, odds_draw, odds_away, books, source, updated_at)
   VALUES (?, 'epl', ?, ?, ?, ?, ?, 2.0, 3.2, 4.0, 6, 'live', ?)`,
);

test('/api/resultado (la ficha): una publicación de fútbol que no suma 1 no se puntúa, como en vivo', async () => {
  logFb.run('res-suma', null, h(-20), 'a', 'b', 'Local Res', 'Visitante Res', 0.6, 0.3, 0.3, h(-26), 1, 0, h(-1));
  const { buildApp } = await import('./app.ts');
  const { configAuth } = await import('./auth/mode.ts');
  const { LimiteDeIntentos } = await import('./auth/rateLimit.ts');
  const e = { NODE_ENV: 'test', APP_TIMEZONE: 'Europe/Madrid' } as NodeJS.ProcessEnv;
  const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
  const r = (await app.inject({ method: 'GET', url: '/api/resultado/football/res-suma' })).json();
  await app.close();
  assert.equal(r.evaluacion.motivo, 'publicacion-invalida', 'antes: legado, 0,6 / 0,3 / 0,1 y «acertó»');
  assert.equal(r.acerto, null);
});

test('Partidos sin instantánea: el visitante guardado; la que no suma 1 sale «invalida», no con un visitante inventado', async () => {
  const { explorarPartidos } = await import('./partidos/explorador.ts');
  upFb.run('u-suma', h(10), 'Local Exp', 'Visitante Exp', 'le', 've', ahora.toISOString());
  logFb.run('exp-suma', 'u-suma', h(10), 'le', 've', 'Local Exp', 'Visitante Exp', 0.45, 0.25, 0.4, ahora.toISOString(), null, null, null);
  upFb.run('u-bien', h(11), 'Local Bien', 'Visitante Bien', 'lb', 'vb', ahora.toISOString());
  logFb.run('exp-bien', 'u-bien', h(11), 'lb', 'vb', 'Local Bien', 'Visitante Bien', 0.5, 0.3, 0.19999, ahora.toISOString(), null, null, null);
  const x = explorarPartidos({ desde: h(0), hasta: h(24), sports: ['football'] }, ahora);
  const suma = x.filas.find((f) => f.matchKey === 'exp-suma')!;
  assert.equal(suma.prediccion, null, 'antes: 0,45 / 0,25 / 0,30');
  assert.equal(suma.sinPrediccion, 'invalida');
  assert.deepEqual(x.filas.find((f) => f.matchKey === 'exp-bien')!.prediccion?.probs, [0.5, 0.3, 0.19999]);
});

test('Destacados: el visitante guardado, y la que no suma 1 no entra', async () => {
  const { mejoresPartidos } = await import('./picks/top.ts');
  const r = mejoresPartidos(ahora, 48);
  assert.equal(r.partidos.find((p) => p.matchKey === 'exp-suma'), undefined, 'antes: visitante 0,30000000000000004');
  const bien = r.partidos.find((p) => p.matchKey === 'exp-bien')!;
  assert.deepEqual(bien.opciones.map((o) => o.p), [0.5, 0.3, 0.19999]);
});

test('pendientesDeResultado, contra la base: empezados sin resultado; no los futuros, ni los publicados tarde, ni los resueltos', async () => {
  const { pendientesDeResultado } = await import('./evaluation/live.ts');
  // Una liga distinta por fila, para reconocerlas entre las demás de la base.
  const ins = db.prepare(
    `INSERT INTO fb_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name,
       prob_home, prob_draw, prob_away, predicted_at, home_goals, away_goals, resolved_at, model_version)
     VALUES (?, ?, ?, 'x', 'y', 'X', 'Y', 0.5, 0.3, 0.2, ?, ?, ?, ?, 'fb-v2')`,
  );
  ins.run('pend-1', 'pend-empezado', h(-3), h(-10), null, null, null);
  ins.run('pend-futuro', 'pend-futuro', h(5), h(-10), null, null, null);
  ins.run('pend-tarde', 'pend-tarde', h(-3), h(-1), null, null, null);
  ins.run('pend-resuelto', 'pend-resuelto', h(-4), h(-10), 2, 2, h(-1));
  const p = pendientesDeResultado('football', ahora).filter((x) => x.liga?.startsWith('pend-'));
  assert.deepEqual(p.map((x) => x.liga), ['pend-empezado'], 'un empate resuelto (2-2) no está pendiente');
});

test('«Hoy»: el favorito se elige con el visitante guardado, no con el complemento', async () => {
  const { partidosDeHoy } = await import('./today.ts');
  // Suma 0,9: con el complemento el visitante saldría 0,45; guardado es 0,35.
  upFb.run('u-hoy', h(1), 'Local Hoy', 'Visitante Hoy', 'lh', 'vh', ahora.toISOString());
  // Con las «mostradas» ya escritas: sin ellas, rellenarMostrado las calcula con el post-proceso.
  db.prepare(
    `INSERT INTO fb_prediction_log (match_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name,
       prob_home, prob_draw, prob_away, shown_home, shown_draw, shown_away, reliability, predicted_at, model_version)
     VALUES ('hoy-1', 'epl', 'u-hoy', ?, 'lh', 'vh', 'Local Hoy', 'Visitante Hoy', 0.3, 0.25, 0.35, 0.3, 0.25, 0.35, 'medium', ?, 'fb-v2')`,
  ).run(h(1), ahora.toISOString());
  const p = partidosDeHoy(ahora).partidos.find((x) => x.partido.includes('Local Hoy'))!;
  assert.equal(p.favorito, 'Visitante Hoy');
  assert.equal(p.probabilidad, 0.35);
});
