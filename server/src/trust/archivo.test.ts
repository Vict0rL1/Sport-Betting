// EL FALLO (24-dic): Boca–Aldosivi con ventaja y a apostar, con un archivo argentino que acaba en marzo de 2020
// y la ficha diciendo «Resultados al día», porque la fecha era la de la Premier.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { archivoCaducado, pausaMaxima, ultimoResultadoDe } = await import('./archivo.ts');
const { archivoAlDia } = await import('./dataQuality.ts');
const { getDb } = await import('../db.ts');
const { SPORT_IDS } = await import('../sports.ts');
const db = getDb();
const futbol = (liga: string, dia: string) => db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES (?, 2026, ?, 'a', 'b', 1, 0, 'H')").run(liga, dia);
const baloncesto = (liga: string, dia: string) => db.prepare('INSERT INTO bb_games (league, season, game_date, home_id, away_id, home_pts, away_pts) VALUES (?, 2026, ?, ?, ?, 100, 90)').run(liga, dia, 'a', 'b');

test('cada competición con su fecha: la Premier al día no tapa a la argentina de 2020', () => {
  futbol('epl', '20261222');
  futbol('argentina', '20200309');
  const hoy = new Date('2026-12-24T12:00:00Z');
  assert.equal(ultimoResultadoDe('football', 'epl'), '2026-12-22');
  assert.equal(archivoCaducado('football', 'epl', hoy), null);
  const o = archivoCaducado('football', 'argentina', hoy);
  assert.equal(o?.grave, true);
  assert.match(o!.texto, /2020-03-09/);
  assert.equal(o!.explicacion?.codigo, 'confianza.ood.archivoCaducado');
});

test('una pausa normal no es un archivo caducado: el primer día de cada temporada se puede apostar', () => {
  for (const [liga, ultimo, estreno] of [['nba', '20260413', '2026-10-20'], ['wnba', '20261101', '2027-05-14'], ['ncaab', '20260315', '2026-11-02'], ['ncaaw', '20260405', '2026-11-02']]) {
    baloncesto(liga, ultimo);
    assert.equal(archivoCaducado('basketball', liga, new Date(`${estreno}T20:00:00Z`)), null, liga);
  }
  futbol('brasileirao', '20261203');
  assert.equal(archivoCaducado('football', 'brasileirao', new Date('2027-04-10T20:00:00Z')), null);
  db.prepare("INSERT INTO bsb_games (league, season, game_date, game_number, home_id, away_id, home_runs, away_runs) VALUES ('mlb', 2026, '20260927', 0, 'a', 'b', 1, 0)").run();
  assert.equal(archivoCaducado('baseball', 'mlb', new Date('2027-04-01T20:00:00Z')), null);
  assert.ok(archivoCaducado('baseball', 'mlb', new Date('2027-06-15T20:00:00Z')), 'dos meses y medio de temporada sin un resultado, sí');
});

test('sin archivo no hay nada que juzgar, y todos los deportes tienen límite', () => {
  assert.equal(archivoCaducado('football', 'no-existe', new Date()), null);
  for (const s of SPORT_IDS) assert.ok(pausaMaxima(s, 'x') > 60 && pausaMaxima(s, 'x') < 300, s);
});

test('un resultado suelto no levanta el freno, y una pausa de selecciones no es un archivo viejo (revisión quant)', () => {
  for (let i = 0; i < 30; i++) db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES ('parada', 2020, '20200301', ?, 'b', 1, 0, 'H')").run(`l${i}`);
  futbol('parada', '20261220');
  assert.ok(archivoCaducado('football', 'parada', new Date('2026-12-24T12:00:00Z')));
  for (let i = 0; i < 20; i++) db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES ('parada', 2026, '20261221', ?, 'b', 1, 0, 'H')").run(`n${i}`);
  assert.equal(archivoCaducado('football', 'parada', new Date('2026-12-24T12:00:00Z')), null, 'con la temporada de verdad, sí');
  const hoy = new Date('2025-11-22T15:00:00Z');
  assert.equal(archivoAlDia('2025-11-09', hoy, 28).estado, 'ok');
  assert.equal(archivoAlDia('2025-11-09', hoy).estado, 'aviso');
});

test('el primer domingo de la NFL no se para: la pausa se mide como la mira el freno (revisión quant)', () => {
  const meter = db.prepare("INSERT INTO naf_games (league, season, week, game_date, home_id, away_id, home_points, away_points) VALUES ('nfl', ?, ?, ?, ?, 'x', 20, 10)");
  const jornada = (dia: string, n: number, temporada: number) => {
    for (let i = 0; i < n; i++) meter.run(temporada, Number(dia.slice(4)), dia, `t${i}`);
  };
  jornada('20260104', 16, 2025);
  jornada('20260118', 13, 2025); // las eliminatorias
  jornada('20260910', 3, 2026);
  assert.equal(archivoCaducado('nfl', 'nfl', new Date('2026-09-13T17:00:00Z')), null);
  assert.ok(archivoCaducado('nfl', 'nfl', new Date('2026-10-13T17:00:00Z')), 'un mes después sin nada nuevo, sí');
});
