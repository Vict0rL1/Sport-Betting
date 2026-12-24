// 24-dic: si ESPN daba la lista de equipos pero fallaban los calendarios (503, 429, una página HTML),
// cada fallo era «sin partidos», la descarga salía vacía o a medias, y la liga entera se borraba y se
// cambiaba por eso con la pasada dada por buena. Ahora una descarga que trae claramente menos de lo que
// hay guardado de las mismas temporadas no lo sustituye: es un fallo de ESPN, con su reserva y su aviso.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { simularFetch } from '../../test/setup.ts';

const { getDb } = await import('../../db.ts');
const { actualizarHistoriaBaloncesto } = await import('./actualizar.ts');
const { basketballConfig } = await import('../../config.ts');
const { recomputeBasketballRatings } = await import('../ratings.ts');

const db = getDb();
const liga = (id: string) => basketballConfig.leagues.find((l) => l.id === id)!;
const EQUIPOS = ['Fuertes', 'Flojos', 'Medios', 'Nuevos'];
const TEMPORADAS = [2026, 2027];

const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
const listaDeEquipos = () => json({ sports: [{ leagues: [{ teams: EQUIPOS.map((n, i) => ({ team: { id: String(i + 1), displayName: n } })) }] }] });
/** Lo que ESPN tiene de verdad: 20 partidos por temporada, y los 4 últimos de 2026 son de playoffs. */
const REALES = TEMPORADAS.flatMap((season) =>
  Array.from({ length: 20 }, (_, i) => ({ season, dia: `${season}01${String(i + 1).padStart(2, '0')}`, local: EQUIPOS[i % 4], visitante: EQUIPOS[(i + 1) % 4], playoff: season === 2026 && i >= 16 })),
);
const evento = (p: (typeof REALES)[number]) => {
  const date = `${p.dia.slice(0, 4)}-${p.dia.slice(4, 6)}-${p.dia.slice(6)}T20:00Z`;
  return {
    date,
    seasonType: { type: p.playoff ? 3 : 2 },
    competitions: [{ date, status: { type: { completed: true } }, competitors: [{ homeAway: 'home', team: { displayName: p.local }, score: '100' }, { homeAway: 'away', team: { displayName: p.visitante }, score: '90' }] }],
  };
};
/** El calendario de un equipo, como lo da ESPN sano; con `seasontype`, solo esa parte. */
function calendario(url: string): Response {
  const [, equipo, season] = /\/teams\/(\d+)\/schedule\?season=(\d+)/.exec(url)!;
  const tipo = /seasontype=(\d)/.exec(url)?.[1];
  const nombre = EQUIPOS[Number(equipo) - 1];
  return json({ events: REALES.filter((p) => p.season === Number(season) && (p.local === nombre || p.visitante === nombre) && (!tipo || p.playoff === (tipo === '3'))).map(evento) });
}
/** ESPN simulada: la lista de equipos siempre contesta; los calendarios, lo que diga el caso. */
const espn = (calendarios: (url: string, n: number) => Response) => {
  let n = 0;
  return (async (url: string) => (String(url).endsWith('/teams') ? listaDeEquipos() : calendarios(String(url), ++n))) as unknown as typeof fetch;
};
const sinRed = () => simularFetch(() => new Response('bloqueado', { status: 403 }));
const esperar = async () => undefined;

const foto = (id: string) => ({
  partidos: db.prepare('SELECT season, game_date, home_id, away_id, home_pts, away_pts, is_playoff FROM bb_games WHERE league = ? ORDER BY game_date, home_id').all(id),
  equipos: db.prepare('SELECT id, name FROM bb_teams WHERE league = ? ORDER BY id').all(id),
  ratings: db.prepare('SELECT team_id, elo, games_played FROM bb_team_ratings WHERE league = ? ORDER BY team_id').all(id),
});

beforeEach(() => {
  sinRed(); // las reservas de la NBA (538 y hoopR) usan el fetch global
  db.exec('DELETE FROM bb_games; DELETE FROM bb_teams; DELETE FROM bb_team_ratings');
  const equipo = db.prepare('INSERT INTO bb_teams (id, league, name) VALUES (?, ?, ?)');
  const ins = db.prepare('INSERT INTO bb_games (league, season, game_date, home_id, away_id, home_pts, away_pts, is_playoff) VALUES (?, ?, ?, ?, ?, 100, 90, ?)');
  for (const l of ['nba', 'ncaab']) {
    for (const n of EQUIPOS) equipo.run(n.toLowerCase(), l, n);
    for (const p of REALES) ins.run(l, p.season, p.dia, p.local.toLowerCase(), p.visitante.toLowerCase(), p.playoff ? 1 : 0);
  }
  recomputeBasketballRatings();
});

const CASOS: [string, (url: string, n: number) => Response][] = [
  ['503', () => new Response('x', { status: 503 })],
  ['una página HTML con 200', () => new Response('<html>Access Denied</html>', { status: 200 })],
  ['un JSON de error sin calendario', () => json({ code: 500, message: 'error' })],
  ['429 desde el segundo', (url, n) => (n === 1 ? calendario(url) : new Response('x', { status: 429 }))],
  ['calendarios vacíos', () => json({ events: [] })],
  ['404 en todos', () => new Response('x', { status: 404 })],
  // Son 4 de 40 partidos: en el total no se notaría.
  ['solo la postemporada', (url) => (url.includes('seasontype=3') ? new Response('x', { status: 503 }) : calendario(url))],
  ['la temporada en curso vacía', (url) => (url.includes('season=2027') ? json({ events: [] }) : calendario(url))],
];
for (const [nombre, calendarios] of CASOS) {
  for (const source of ['auto', 'espn'] as const) {
    test(`calendarios que fallan (${nombre}, ${source}): la liga queda como estaba y sale en fallidas`, async () => {
      const antes = { nba: foto('nba'), ncaab: foto('ncaab') };
      const lineas: string[] = [];
      const r = await actualizarHistoriaBaloncesto({ leagues: [liga('nba'), liga('ncaab')], seasons: TEMPORADAS, source, fetch: espn(calendarios), esperar, log: (l) => lineas.push(l) });
      assert.deepEqual(r.fallidas, ['nba', 'ncaab']);
      assert.equal(r.total, 0);
      assert.deepEqual({ nba: foto('nba'), ncaab: foto('ncaab') }, antes);
      assert.ok(lineas.some((l) => l.includes('ESPN falló para nba')), lineas.join('\n'));
    });
  }
}

test('un calendario suelto que falla (404) no tumba la liga: sus partidos llegan por el rival', async () => {
  const lineas: string[] = [];
  const fetch = espn((url) => (url.includes('/teams/1/') ? new Response('x', { status: 404 }) : calendario(url)));
  const r = await actualizarHistoriaBaloncesto({ leagues: [liga('ncaab')], seasons: TEMPORADAS, source: 'auto', fetch, esperar, log: (l) => lineas.push(l) });
  assert.deepEqual(r.fallidas, []);
  assert.equal(foto('ncaab').partidos.length, 40);
  assert.ok(lineas.some((l) => /2 calendario\(s\) sin respuesta/.test(l)), lineas.join('\n'));
});

test('ESPN sana: la liga se sustituye, y una corrección pequeña no la frena', async () => {
  const r = await actualizarHistoriaBaloncesto({
    leagues: [liga('ncaab')], seasons: TEMPORADAS, source: 'auto', esperar, log: () => undefined,
    fetch: espn((url) => calendario(url)),
  });
  assert.deepEqual(r.fallidas, []);
  assert.equal(r.total, 40);
  db.prepare("INSERT INTO bb_games (league, season, game_date, home_id, away_id, home_pts, away_pts) VALUES ('ncaab', 2027, '20270125', 'fuertes', 'flojos', 100, 90)").run();
  const r2 = await actualizarHistoriaBaloncesto({ leagues: [liga('ncaab')], seasons: TEMPORADAS, source: 'auto', esperar, log: () => undefined, fetch: espn((url) => calendario(url)) });
  assert.deepEqual(r2.fallidas, []);
  assert.equal(foto('ncaab').partidos.length, 40, 'un partido que ESPN retiró se va');
});

// De agosto a mayo se pide ya la temporada siguiente de la WNBA, que aún no tiene calendario. No se sabe
// con qué contesta ESPN: sea lo que sea, no puede dejar sin renovar las que sí existen.
for (const [nombre, sinEmpezar] of [
  ['500', () => new Response('x', { status: 500 })],
  ['un JSON sin calendario', () => json({ code: 400, message: 'season not found' })],
] as [string, () => Response][]) {
  test(`la temporada más nueva aún no existe (${nombre}): se deja de preguntar por ella y las demás se renuevan`, async () => {
    let de2028 = 0;
    const fetch = espn((url) => (url.includes('season=2028') ? (de2028++, sinEmpezar()) : calendario(url)));
    const equipos = Array.from({ length: 12 }, (_, i) => ({ team: { id: String((i % 4) + 1), displayName: EQUIPOS[i % 4] } }));
    const muchos = (async (url: string) => (String(url).endsWith('/teams') ? json({ sports: [{ leagues: [{ teams: equipos }] }] }) : fetch(url))) as unknown as typeof fetch;
    const r = await actualizarHistoriaBaloncesto({ leagues: [liga('ncaab')], seasons: [...TEMPORADAS, 2028], source: 'espn', fetch: muchos, esperar, log: () => undefined });
    assert.deepEqual(r.fallidas, []);
    assert.equal(r.total, 40);
    assert.ok(de2028 <= 36, `${de2028} peticiones de una temporada sin calendario`);
  });
}

test('fallos sueltos en la postemporada (menos de la mitad) no dejan la liga sin renovar', async () => {
  // Los 4 de playoffs de 2026 se ven desde dos equipos; aquí falta uno de ellos en los dos.
  const unoMenos = (url: string) => {
    if (!url.includes('seasontype=3')) return calendario(url);
    const oculto = REALES.find((p) => p.playoff)!;
    const nombre = EQUIPOS[Number(/\/teams\/(\d+)/.exec(url)![1]) - 1];
    const season = Number(/season=(\d+)/.exec(url)![1]);
    return json({ events: REALES.filter((p) => p.playoff && p !== oculto && p.season === season && (p.local === nombre || p.visitante === nombre)).map(evento) });
  };
  const r = await actualizarHistoriaBaloncesto({ leagues: [liga('ncaab')], seasons: TEMPORADAS, source: 'espn', fetch: espn(unoMenos), esperar, log: () => undefined });
  assert.deepEqual(r.fallidas, []);
  assert.equal(r.total, 39);
});

const CSV_538 = '_iscopy,lg_id,date_game,year_id,pts,opp_pts,game_location,fran_id,opp_fran,forecast,is_playoffs\n0,NBA,1/5/2015,2015,100,90,H,Lakers,Celtics,0.5,0\n';
/** hoopR con los mismos partidos que ESPN (la descarga exige más de 10.000 caracteres). */
const csvHoopr = (partidos: typeof REALES) =>
  'season,season_type,date,home_score,away_score,home_display_name,away_display_name,relleno\n' +
  partidos.map((p) => `${p.season},${p.playoff ? 3 : 2},${p.dia.slice(0, 4)}-${p.dia.slice(4, 6)}-${p.dia.slice(6)}T20:00Z,100,90,${p.local},${p.visitante},${'x'.repeat(600)}\n`).join('');

test('NBA: si la reserva solo llega a 2015 (hoopR no contesta), tampoco sustituye a lo guardado', async () => {
  simularFetch((url) => (url.includes('fivethirtyeight') ? new Response(CSV_538, { status: 200 }) : new Response('x', { status: 503 })));
  const antes = foto('nba');
  const r = await actualizarHistoriaBaloncesto({ leagues: [liga('nba')], seasons: TEMPORADAS, source: 'auto', fetch: espn(() => new Response('x', { status: 503 })), esperar, log: () => undefined });
  assert.deepEqual(r.fallidas, ['nba']);
  assert.deepEqual(foto('nba'), antes);
});

test('NBA: con la reserva completa, la liga se renueva con ella y no queda como fallida', async () => {
  simularFetch((url) => (url.includes('fivethirtyeight') ? new Response(CSV_538, { status: 200 }) : new Response(csvHoopr(REALES), { status: 200 })));
  const r = await actualizarHistoriaBaloncesto({ leagues: [liga('nba')], seasons: TEMPORADAS, source: 'auto', fetch: espn(() => new Response('x', { status: 503 })), esperar, log: () => undefined });
  assert.deepEqual(r.fallidas, []);
  assert.equal(r.porLiga.nba.fuente, 'fivethirtyeight+hoopr');
  assert.equal(foto('nba').partidos.length, 41);
});

test('NBA: la reserva no sustituye a lo guardado si llama de otra forma a los equipos (revisión de data-guardian)', async () => {
  // ESPN: «oklahoma-city-thunder»; la reserva: «thunder». Con el cambio, los próximos partidos se quedaban con ids
  // que ya no existen, el modelo los calculaba con 1500 contra 1500 y esa predicción entraba en el libro mayor.
  db.exec("UPDATE bb_games SET home_id = 'ciudad-' || home_id, away_id = 'ciudad-' || away_id WHERE league = 'nba'; UPDATE bb_teams SET id = 'ciudad-' || id WHERE league = 'nba'");
  recomputeBasketballRatings();
  simularFetch((url) => (url.includes('fivethirtyeight') ? new Response(CSV_538, { status: 200 }) : new Response(csvHoopr(REALES), { status: 200 })));
  const antes = foto('nba');
  const lineas: string[] = [];
  const r = await actualizarHistoriaBaloncesto({ leagues: [liga('nba')], seasons: TEMPORADAS, source: 'auto', fetch: espn(() => new Response('x', { status: 503 })), esperar, log: (l) => lineas.push(l) });
  assert.deepEqual(r.fallidas, ['nba']);
  assert.deepEqual(foto('nba'), antes);
  assert.ok(lineas.some((l) => /otros ids/.test(l)), lineas.join('\n'));
});

test('NBA: una base de la reserva sí se renueva con ella, aunque la última temporada tenga otros equipos o acabe de empezar', async () => {
  // Solo 538 (hasta 2015, con un club que ya no se llama así), y luego la reserva entera.
  db.exec("DELETE FROM bb_games WHERE league = 'nba'; DELETE FROM bb_teams WHERE league = 'nba'");
  simularFetch((url) => (url.includes('fivethirtyeight') ? new Response(CSV_538, { status: 200 }) : new Response(csvHoopr(REALES), { status: 200 })));
  const caida = { leagues: [liga('nba')], seasons: TEMPORADAS, fetch: espn(() => new Response('x', { status: 503 })), esperar, log: () => undefined };
  assert.equal((await actualizarHistoriaBaloncesto({ ...caida, source: '538' })).total, 1);
  assert.deepEqual((await actualizarHistoriaBaloncesto({ ...caida, source: 'auto' })).fallidas, []);
  assert.equal(foto('nba').partidos.length, 41);
  // Empieza otra temporada y solo han jugado dos: los demás siguen estando.
  const estreno = [...REALES, { season: 2028, dia: '20271020', local: EQUIPOS[0], visitante: EQUIPOS[1], playoff: false }];
  const { RAW_DIR } = await import('../../config.ts');
  fs.rmSync(path.join(RAW_DIR, 'basketball'), { recursive: true, force: true }); // hoopR guarda lo bajado un día
  simularFetch((url) => (url.includes('fivethirtyeight') ? new Response(CSV_538, { status: 200 }) : new Response(csvHoopr(estreno), { status: 200 })));
  assert.deepEqual((await actualizarHistoriaBaloncesto({ ...caida, source: 'auto' })).fallidas, []);
  assert.equal(foto('nba').partidos.length, 42);
});

test('si se dejó de preguntar por la postemporada, no se aceptan menos partidos de los que había', async () => {
  // Con 20 equipos, los del segundo grupo en adelante no contestan: llega más de la mitad, pero falta uno.
  const muchos = Array.from({ length: 20 }, (_, i) => ({ team: { id: String((i % 4) + 1), displayName: EQUIPOS[i % 4] } }));
  let post = 0;
  const f = (async (url: string) => {
    const u = String(url);
    if (u.endsWith('/teams')) return json({ sports: [{ leagues: [{ teams: muchos }] }] });
    if (!u.includes('seasontype=3') || !u.includes('season=2026')) return calendario(u);
    const oculto = REALES.find((p) => p.playoff)!;
    if (++post > 4) return new Response('x', { status: 503 });
    const nombre = EQUIPOS[Number(/\/teams\/(\d+)/.exec(u)![1]) - 1];
    return json({ events: REALES.filter((p) => p.playoff && p !== oculto && (p.local === nombre || p.visitante === nombre)).map(evento) });
  }) as unknown as typeof fetch;
  const antes = foto('ncaab');
  const r = await actualizarHistoriaBaloncesto({ leagues: [liga('ncaab')], seasons: TEMPORADAS, source: 'espn', fetch: f, esperar, log: () => undefined });
  assert.deepEqual(r.fallidas, ['ncaab']);
  assert.deepEqual(foto('ncaab'), antes);
});
