// EL FALLO (24-dic, revisión quant): una predicción se resolvía con OTRO partido de los mismos dos equipos,
// a veces antes de que el suyo empezara, y la apuesta de papel se liquidaba con ese resultado para siempre.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './test/setup.ts';

const { getDb } = await import('./db.ts');
const { resolveBaseballPredictions, matchKey: claveMlb } = await import('./baseball/trackRecord.ts');
const { resolveGamePredictions } = await import('./basketball/trackRecord.ts');
const { resolveNhlPredictions } = await import('./nhl/trackRecord.ts');
const { resolveNflPredictions } = await import('./nfl/trackRecord.ts');
const { resolvePredictions } = await import('./trackRecord.ts');
const { resolveFootballPredictions } = await import('./football/trackRecord.ts');
const { findGameResult, findTennisResult } = await import('./results.ts');
const { settle } = await import('./paper/bankroll.ts');
const db = getDb();

const T = (s: string) => new Date(s);
let n = 0;
// Los registros no se pueden vaciar (inmutables): cada prueba usa sus propios equipos.
let eq: [string, string];
beforeEach(() => {
  n++;
  eq = [`H${n}`, `A${n}`];
});

const mlb = (dia: string, hr: number, ar: number, num = 0) =>
  db.prepare("INSERT INTO bsb_games (league, season, game_date, game_number, home_id, away_id, home_runs, away_runs) VALUES ('mlb', 2026, ?, ?, ?, ?, ?, ?)").run(dia, num, eq[0], eq[1], hr, ar);
const predMlb = (clave: string, commence: string, predicha = '2026-01-01T00:00:00Z') =>
  db.prepare("INSERT INTO bsb_prediction_log (match_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'mlb', ?, ?, ?, ?, 'Local', 'Visita', 0.6, 'high', ?)").run(`${clave}${n}`, `ev-${clave}${n}`, commence, eq[0], eq[1], predicha);
const deMlb = (clave: string) => db.prepare('SELECT home_runs AS h, away_runs AS a, resolved_at AS r FROM bsb_prediction_log WHERE match_key = ?').get(`${clave}${n}`) as { h: number | null; a: number | null; r: string | null };
const papel = (deporte: string, clave: string, commence: string, seleccion = 'Local') =>
  db.prepare("INSERT INTO paper_bets (placed_at, sport, match_key, event_id, label, selection, p_model, p_market, odds, stake, bankroll_at, commence_time) VALUES ('2026-01-02T00:00:00Z', ?, ?, ?, 'x', ?, 0.6, 0.5, 2, 20, 1000, ?)").run(deporte, clave, `ev-${clave}`, seleccion, commence);

test('MLB: el partido de hoy de una serie no recibe el marcador de ayer; espera al suyo', () => {
  mlb('20260704', 7, 2);
  predMlb('hoy', '2026-07-05T23:05:00Z');
  papel('baseball', `hoy${n}`, '2026-07-05T23:05:00Z');
  for (const ahora of ['2026-07-05T12:00:00Z', '2026-07-06T03:00:00Z']) {
    resolveBaseballPredictions(T(ahora));
    settle(T(ahora));
    assert.deepEqual({ ...deMlb('hoy') }, { h: null, a: null, r: null }, `a las ${ahora}`);
  }
  assert.equal(findGameResult('baseball', { league: 'mlb', homeId: eq[0], awayId: eq[1], commenceTime: '2026-07-05T23:05:00Z' }, T('2026-07-05T12:00:00Z')), null, 'la tarjeta tampoco');
  mlb('20260705', 1, 4);
  resolveBaseballPredictions(T('2026-07-06T12:00:00Z'));
  settle(T('2026-07-06T12:00:00Z'));
  assert.equal(deMlb('hoy').a, 4);
  assert.equal((db.prepare('SELECT status FROM paper_bets WHERE match_key = ?').get(`hoy${n}`) as { status: string }).status, 'lost');
});

test('MLB: el de las 19:10 del Pacífico del 4 (el 5 en UTC) es el del 4, y no comparte clave con el del 5 a mediodía', () => {
  mlb('20260704', 9, 1);
  mlb('20260705', 0, 6);
  predMlb('noche', '2026-07-05T02:10:00Z');
  resolveBaseballPredictions(T('2026-07-07T12:00:00Z'));
  assert.deepEqual([deMlb('noche').h, deMlb('noche').a], [9, 1]);
  const fila = (c: string) => ({ league: 'mlb', home_id: 'LAN', away_id: 'SDN', commence_time: c }) as never;
  assert.notEqual(claveMlb(fila('2026-07-05T02:10:00Z')), claveMlb(fila('2026-07-05T20:10:00Z')));
});

test('MLB: en una doble jornada, el de mediodía es el primero y el de la noche el segundo', () => {
  mlb('20260710', 3, 2, 1);
  mlb('20260710', 0, 8, 2);
  predMlb('primero', '2026-07-10T17:05:00Z');
  predMlb('segundo', '2026-07-10T23:05:00Z');
  resolveBaseballPredictions(T('2026-07-12T12:00:00Z'));
  assert.deepEqual([deMlb('primero').a, deMlb('segundo').a], [2, 8]);
});

test('MLB aplazado: se queda con el partido de más de la doble jornada siguiente, nunca con el que ya tocaba', () => {
  mlb('20260716', 5, 4);
  predMlb('lluvia', '2026-07-15T23:05:00Z');
  predMlb('siguiente', '2026-07-16T23:05:00Z');
  resolveBaseballPredictions(T('2026-07-18T12:00:00Z'));
  assert.equal(deMlb('siguiente').h, 5);
  assert.equal(deMlb('lluvia').h, null, 'un solo partido al día siguiente es de la otra predicción');
  // Otra pareja, con doble jornada al día siguiente.
  eq = [`HH${n}`, `AA${n}`];
  mlb('20260716', 1, 0, 1);
  mlb('20260716', 9, 9 - 2, 2);
  predMlb('lluvia2', '2026-07-15T23:05:00Z');
  predMlb('siguiente2', '2026-07-16T23:05:00Z');
  resolveBaseballPredictions(T('2026-07-18T12:00:00Z'));
  assert.deepEqual([deMlb('lluvia2').h, deMlb('siguiente2').h], [1, 9]);
});

test('una resolución de antes del inicio (el fallo ya guardado) vuelve a pendiente y se resuelve con el suyo', () => {
  mlb('20260720', 7, 2);
  mlb('20260721', 1, 3);
  predMlb('vieja', '2026-07-21T23:05:00Z');
  db.prepare("UPDATE bsb_prediction_log SET home_runs = 7, away_runs = 2, resolved_at = '2026-07-21T12:00:00Z' WHERE match_key = ?").run(`vieja${n}`);
  papel('baseball', `vieja${n}`, '2026-07-21T23:05:00Z');
  settle(T('2026-07-22T05:00:00Z'));
  assert.equal((db.prepare('SELECT status FROM paper_bets WHERE match_key = ?').get(`vieja${n}`) as { status: string }).status, 'pending', 'el banco no liquida con una resolución imposible');
  resolveBaseballPredictions(T('2026-07-22T12:00:00Z'));
  assert.deepEqual([deMlb('vieja').h, deMlb('vieja').a], [1, 3]);
});

const nba = (dia: string, h: number, a: number) =>
  db.prepare("INSERT INTO bb_games (league, season, game_date, home_id, away_id, home_pts, away_pts) VALUES ('nba', 2027, ?, ?, ?, ?, ?)").run(dia, eq[0], eq[1], h, a);
const predNba = (clave: string, commence: string) =>
  db.prepare("INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'nba', ?, ?, ?, ?, 'Local', 'Visita', 0.6, 'high', '2026-01-01T00:00:00Z')").run(`${clave}${n}`, `ev-${clave}${n}`, commence, eq[0], eq[1]);
const deNba = (clave: string) => (db.prepare('SELECT home_pts AS h FROM bb_prediction_log WHERE game_key = ?').get(`${clave}${n}`) as { h: number | null }).h;

test('NBA: el partido 2 de la serie no recibe el del partido 1, y el archivo guarda el día en UTC', () => {
  nba('20261224', 110, 100);
  predNba('dos', '2026-12-26T00:30:00Z');
  for (const ahora of ['2026-12-25T12:00:00Z', '2026-12-26T05:00:00Z']) resolveGamePredictions(T(ahora));
  assert.equal(deNba('dos'), null);
  nba('20261226', 90, 95);
  resolveGamePredictions(T('2026-12-26T12:00:00Z'));
  assert.equal(deNba('dos'), 90);
});

test('NBA: un partido suelto al día siguiente no se adivina (revisión quant); el mismo evento con otra hora, sí', () => {
  nba('20270111', 101, 99);
  predNba('suelto', '2027-01-10T01:00:00Z');
  resolveGamePredictions(T('2027-01-13T12:00:00Z'));
  assert.equal(deNba('suelto'), null, 'puede ser otro partido de la serie que no se registró');
  // El proveedor lo movió un día: el mismo evento, registrado otra vez con su hora nueva.
  db.prepare("INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'nba', ?, '2027-01-11T01:00:00Z', ?, ?, 'Local', 'Visita', 0.6, 'high', '2027-01-09T00:00:00Z')").run(`movido${n}`, `ev-suelto${n}`, eq[0], eq[1]);
  resolveGamePredictions(T('2027-01-13T12:00:00Z'));
  assert.deepEqual([deNba('suelto'), deNba('movido')], [101, 101]);
});

test('NHL: dos partidos seguidos en el mismo campo; el primero sin cargar no recibe el segundo', () => {
  const g = db.prepare("INSERT INTO nhl_games (id, season, game_type, game_date, home_id, away_id, home_goals, away_goals, fuente, ingested_at) VALUES (?, 2026, 2, ?, ?, ?, ?, ?, 'test', '2026-01-01')");
  const p = db.prepare("INSERT INTO nhl_prediction_log (match_key, league, upcoming_id, commence_time, season, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'nhl', ?, ?, 2026, ?, ?, 'Local', 'Visita', 0.5, 'high', '2026-01-01T00:00:00Z')");
  p.run(`uno${n}`, `ev-uno${n}`, '2026-12-11T00:00:00Z', eq[0], eq[1]);
  p.run(`dos${n}`, `ev-dos${n}`, '2026-12-12T00:00:00Z', eq[0], eq[1]);
  g.run(9000 + n, '2026-12-11', eq[0], eq[1], 4, 1);
  resolveNhlPredictions(T('2026-12-13T12:00:00Z'));
  const de = (k: string) => (db.prepare('SELECT home_goals AS h FROM nhl_prediction_log WHERE match_key = ?').get(`${k}${n}`) as { h: number | null }).h;
  assert.deepEqual([de('uno'), de('dos')], [null, 4]);
});

test('NFL: un partido movido del domingo al martes sigue siendo el mismo', () => {
  db.prepare("INSERT INTO naf_games (league, season, week, game_date, home_id, away_id, home_points, away_points) VALUES ('nfl', 2026, 15, '20261222', ?, ?, 20, 17)").run(eq[0], eq[1]);
  db.prepare("INSERT INTO naf_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'nfl', '2026-12-20T18:00:00Z', ?, ?, 'Local', 'Visita', 0.5, 'high', '2026-01-01T00:00:00Z')").run(`nfl${n}`, eq[0], eq[1]);
  resolveNflPredictions(T('2026-12-23T12:00:00Z'));
  assert.equal((db.prepare('SELECT home_points AS h FROM naf_prediction_log WHERE match_key = ?').get(`nfl${n}`) as { h: number | null }).h, 20);
});

const atp = (torneo: string, inicio: string, gana: number, pierde: number, extra: { level?: string; round?: string; score?: string } = {}) =>
  db.prepare("INSERT INTO matches (tour, tourney_id, tourney_name, tourney_date, level, round, winner_id, loser_id, score) VALUES ('atp', ?, ?, ?, ?, ?, ?, ?, ?)").run(torneo + inicio, torneo, inicio, extra.level ?? '250', extra.round ?? 'QF', gana, pierde, extra.score ?? '6-4 6-4');
const predAtp = (clave: string, torneo: string, commence: string, a: number, b: number) =>
  db.prepare("INSERT INTO prediction_log (match_key, tour, upcoming_id, tournament_name, commence_time, p1_id, p2_id, p1_name, p2_name, prob1, reliability, predicted_at) VALUES (?, 'atp', ?, ?, ?, ?, ?, 'Uno', 'Dos', 0.5, 'high', '2026-01-01T00:00:00Z')").run(clave, `ev-${clave}`, torneo, commence, a, b);
const deAtp = (clave: string) => ({ ...(db.prepare('SELECT winner_id AS g, resolved_at IS NOT NULL AS r FROM prediction_log WHERE match_key = ?').get(clave) as { g: number | null; r: number }) });

test('tenis: una revancha a las tres semanas, o en el torneo siguiente, no recibe el resultado del anterior', () => {
  atp('Dubai', '20270215', 101, 202);
  predAtp('rev', 'ATP Indian Wells', '2027-03-08T18:00:00Z', 101, 202);
  resolvePredictions(T('2027-03-09T12:00:00Z'));
  assert.deepEqual(deAtp('rev'), { g: null, r: 0 });
  // Montecarlo (una semana, categoría M) y Barcelona después: el 8.º día cabe en los dos.
  atp('Monte Carlo Masters', '20270405', 303, 404, { level: 'M' });
  predAtp('mc', 'ATP Monte-Carlo Masters', '2027-04-10T12:00:00Z', 303, 404);
  predAtp('bcn', 'ATP Barcelona Open', '2027-04-15T12:00:00Z', 303, 404);
  resolvePredictions(T('2027-04-16T12:00:00Z'));
  assert.equal(deAtp('mc').g, 303);
  assert.equal(deAtp('bcn').r, 0, 'Barcelona aún no está cargado');
  atp('Barcelona', '20270412', 404, 303, { level: '500' });
  resolvePredictions(T('2027-04-17T12:00:00Z'));
  assert.equal(deAtp('bcn').g, 404);
  assert.equal(findTennisResult('atp', 303, 404, '2027-04-15T12:00:00Z', T('2027-04-17T12:00:00Z'))?.winnerId, 404);
});

test('tenis: en las ATP Finals, el de grupos y la final son partidos distintos', () => {
  atp('Tour Finals', '20261116', 501, 502, { level: 'F', round: 'RR' });
  atp('Tour Finals', '20261116', 502, 501, { level: 'F', round: 'F' });
  predAtp('grupos', 'ATP Finals', '2026-11-18T19:00:00Z', 501, 502);
  predAtp('final', 'ATP Finals', '2026-11-22T17:00:00Z', 501, 502);
  resolvePredictions(T('2026-11-24T12:00:00Z'));
  assert.deepEqual([deAtp('grupos').g, deAtp('final').g], [501, 502]);
});

test('tenis: un walkover no lo gana ni lo pierde nadie; la apuesta se anula y no puntúa', async () => {
  atp('Doha', '20270215', 601, 602, { score: 'W/O' });
  predAtp(`atp|wo`, 'ATP Qatar Open', '2027-02-17T12:00:00Z', 601, 602);
  papel('tennis', 'atp|wo', '2027-02-17T12:00:00Z', 'Dos');
  const { getTrackRecord } = await import('./trackRecord.ts');
  const antes = getTrackRecord('atp').resolved;
  resolvePredictions(T('2027-02-19T12:00:00Z'));
  settle(T('2027-02-19T12:00:00Z'));
  assert.deepEqual(deAtp('atp|wo'), { g: null, r: 1 });
  assert.deepEqual({ ...(db.prepare("SELECT status, profit FROM paper_bets WHERE match_key = 'atp|wo'").get() as object) }, { status: 'void', profit: 0 });
  assert.equal(getTrackRecord('atp').resolved, antes);
});

test('MLB: con solo el primero de una doble jornada cargado, el de la noche espera al suyo (revisión quant)', () => {
  mlb('20260812', 9, 1, 1);
  predMlb('nocturno', '2026-08-12T23:05:00Z');
  papel('baseball', `nocturno${n}`, '2026-08-12T23:05:00Z');
  resolveBaseballPredictions(T('2026-08-13T01:00:00Z'));
  settle(T('2026-08-13T01:00:00Z'));
  assert.equal(deMlb('nocturno').h, null);
  mlb('20260812', 0, 5, 2);
  resolveBaseballPredictions(T('2026-08-13T06:00:00Z'));
  assert.deepEqual([deMlb('nocturno').h, deMlb('nocturno').a], [0, 5]);
});

test('MLB: la doble jornada se reparte con la hora del estadio, y a media tarde no se adivina', () => {
  const caso = (local: string, commence: string) => {
    eq = [local, `V${n}${commence}`];
    mlb('20260820', 1, 0, 1);
    mlb('20260820', 2, 0, 2);
    predMlb(`${local}${commence}`, commence);
    resolveBaseballPredictions(T('2026-08-23T12:00:00Z'));
    return deMlb(`${local}${commence}`).h;
  };
  assert.equal(caso('LAN', '2026-08-20T20:10:00Z'), 1, '13:10 en Los Ángeles, 16:10 en Nueva York');
  assert.equal(caso('SEA', '2026-08-21T02:10:00Z'), 2, '19:10 en Seattle');
  assert.equal(caso('BOS', '2026-08-20T20:35:00Z'), null, '16:35 en Boston: ¿el primero de la tarde o el segundo seguido?');
});

test('NFL: un partido adelantado al sábado sigue siendo el mismo (la semana 18)', () => {
  db.prepare("INSERT INTO naf_games (league, season, week, game_date, home_id, away_id, home_points, away_points) VALUES ('nfl', 2026, 18, '20270109', ?, ?, 13, 10)").run(eq[0], eq[1]);
  db.prepare("INSERT INTO naf_prediction_log (match_key, league, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'nfl', '2027-01-10T18:00:00Z', ?, ?, 'Local', 'Visita', 0.5, 'high', '2026-01-01T00:00:00Z')").run(`sab${n}`, eq[0], eq[1]);
  resolveNflPredictions(T('2027-01-10T20:00:00Z'));
  assert.equal((db.prepare('SELECT home_points AS h FROM naf_prediction_log WHERE match_key = ?').get(`sab${n}`) as { h: number | null }).h, 13);
});

test('tenis: con solo el partido de grupos cargado, la final de las ATP Finals espera (revisión quant)', () => {
  atp('Tour Finals', '20261116', 701, 702, { level: 'F', round: 'RR' });
  predAtp('solo-final', 'ATP Finals', '2026-11-22T17:00:00Z', 701, 702);
  resolvePredictions(T('2026-11-23T12:00:00Z'));
  assert.equal(deAtp('solo-final').r, 0);
});

test('lo ya resuelto mal DESPUÉS de empezar (el de ayer cargado tarde) también se corrige, una vez, y deja constancia (revisión data-guardian)', async () => {
  const { setMeta } = await import('./db.ts');
  const { liquidadasConOtroPartido } = await import('./paper/bankroll.ts');
  setMeta('emparejar:revisado:bsb_prediction_log', '');
  mlb('20260901', 9, 1);
  mlb('20260902', 2, 5);
  predMlb('tarde', '2026-09-02T23:10:00Z');
  papel('baseball', `tarde${n}`, '2026-09-02T23:10:00Z');
  // Lo que hacía el código de antes: a las 02:00, con el partido en juego, el marcador de ayer.
  db.prepare("UPDATE bsb_prediction_log SET home_runs = 9, away_runs = 1, resolved_at = '2026-09-03T02:00:00Z' WHERE match_key = ?").run(`tarde${n}`);
  db.prepare("UPDATE paper_bets SET status = 'won', profit = 20, settled_at = '2026-09-03T02:00:00Z' WHERE match_key = ?").run(`tarde${n}`);
  // Uno bien resuelto que no se toca, aunque el de la víspera acabara igual.
  const buena = [`B${n}`, `C${n}`] as [string, string];
  const antes = eq;
  eq = buena;
  mlb('20260901', 3, 2);
  mlb('20260902', 3, 2);
  predMlb('buena', '2026-09-02T23:10:00Z');
  db.prepare("UPDATE bsb_prediction_log SET home_runs = 3, away_runs = 2, resolved_at = '2026-09-03T08:00:00Z' WHERE match_key = ?").run(`buena${n}`);
  eq = antes;
  resolveBaseballPredictions(T('2026-09-04T12:00:00Z'));
  assert.deepEqual([deMlb('tarde').h, deMlb('tarde').a], [2, 5]);
  assert.equal(deMlb('buena').r, '2026-09-03T08:00:00Z');
  const traza = db.prepare("SELECT rows_updated AS n, metrics AS m FROM ingestion_runs WHERE source = 'resultados:corregidos' ORDER BY id DESC LIMIT 1").get() as { n: number; m: string };
  assert.equal(traza.n, 1);
  assert.match(traza.m, new RegExp(`tarde${n}.*9.*1`));
  // La apuesta no se reescribe, pero se sabe que cobró con otro partido.
  assert.equal(liquidadasConOtroPartido().papel >= 1, true);
});

test('un partido adelantado un día no se resuelve y se deshace en bucle: espera a las dos horas (revisión data-guardian)', () => {
  db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES ('epl', 2026, '20261114', ?, ?, 2, 1, 'H')").run(eq[0], eq[1]);
  const alta = db.prepare("INSERT INTO fb_prediction_log (match_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, prob_draw, prob_away, reliability, predicted_at) VALUES (?, 'epl', ?, ?, ?, ?, 'L', 'V', 0.5, 0.3, 0.2, 'high', ?)");
  alta.run(`dom${n}`, `ev-tv${n}`, '2026-11-15T16:00:00Z', eq[0], eq[1], '2026-11-01T00:00:00Z');
  alta.run(`sab${n}`, `ev-tv${n}`, '2026-11-14T16:00:00Z', eq[0], eq[1], '2026-11-05T00:00:00Z');
  const g = (k: string) => (db.prepare('SELECT home_goals AS g FROM fb_prediction_log WHERE match_key = ?').get(`${k}${n}`) as { g: number | null }).g;
  const trazas = () => (db.prepare("SELECT COUNT(*) AS c FROM ingestion_runs WHERE source = 'resultados:corregidos'").get() as { c: number }).c;
  const antes = trazas();
  for (const h of ['20', '21', '22']) resolveFootballPredictions(T(`2026-11-14T${h}:00:00Z`));
  assert.deepEqual([g('sab'), g('dom'), trazas() - antes], [2, null, 0]);
  resolveFootballPredictions(T('2026-11-15T20:00:00Z'));
  assert.deepEqual([g('sab'), g('dom'), trazas() - antes], [2, 2, 0]);
});

test('el repaso no se da por hecho con la historia a medio cargar, y si algo falla no deja nada a medias', async () => {
  const { deshacerAjenas } = await import('./emparejar.ts');
  const { getMeta, setMeta } = await import('./db.ts');
  const marca = 'emparejar:revisado:bb_prediction_log';
  setMeta(marca, '');
  predNba('repaso', '2028-02-10T00:30:00Z');
  db.prepare("UPDATE bb_prediction_log SET home_pts = 90, away_pts = 80, resolved_at = '2028-02-10T04:00:00Z' WHERE game_key = ?").run(`repaso${n}`);
  deshacerAjenas('basketball');
  assert.equal(getMeta(marca), '', 'la historia no llega a febrero de 2028: se repasará otra vez');
  nba('20280208', 90, 80);
  nba('20280210', 100, 95);
  // Un fallo a mitad: ni el resultado se borra ni queda una ejecución a medias.
  db.exec("CREATE TEMP TRIGGER falla BEFORE UPDATE ON bb_prediction_log BEGIN SELECT RAISE(ABORT, 'disco'); END");
  const filas = () => (db.prepare('SELECT COUNT(*) AS c FROM ingestion_runs').get() as { c: number }).c;
  const antes = filas();
  assert.throws(() => deshacerAjenas('basketball'), /disco/);
  db.exec('DROP TRIGGER falla');
  assert.deepEqual([deNba('repaso'), filas()], [90, antes]);
  resolveGamePredictions(T('2028-02-12T12:00:00Z'));
  assert.equal(deNba('repaso'), 100);
  assert.ok(getMeta(marca));
});

test('un partido movido de día no entra en el repaso como ajeno mientras la historia no está completa (revisión quant)', async () => {
  const { setMeta } = await import('./db.ts');
  setMeta('emparejar:revisado:bb_prediction_log', '');
  // Otra liga sin historia: el repaso no se puede dar por hecho y se repite en cada pasada.
  db.prepare("INSERT INTO bb_prediction_log (game_key, league, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at, home_pts, away_pts, resolved_at) VALUES (?, 'liga-sin-historia', '2027-01-20T00:30:00Z', 'x', 'y', 'X', 'Y', 0.5, 'high', '2026-01-01T00:00:00Z', 1, 0, '2027-01-20T09:00:00Z')").run(`sin${n}`);
  nba('20270120', 88, 77);
  predNba('adelantado', '2027-01-21T00:30:00Z');
  db.prepare("INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at) VALUES (?, 'nba', ?, '2027-01-20T00:30:00Z', ?, ?, 'Local', 'Visita', 0.6, 'high', '2027-01-09T00:00:00Z')").run(`nuevo${n}`, `ev-adelantado${n}`, eq[0], eq[1]);
  const trazas = () => (db.prepare("SELECT COUNT(*) AS c FROM ingestion_runs WHERE source = 'resultados:corregidos'").get() as { c: number }).c;
  resolveGamePredictions(T('2027-01-22T12:00:00Z'));
  const antes = trazas();
  for (let i = 0; i < 3; i++) resolveGamePredictions(T('2027-01-22T13:00:00Z'));
  assert.deepEqual([deNba('adelantado'), deNba('nuevo'), trazas() - antes], [88, 88, 0]);
});
