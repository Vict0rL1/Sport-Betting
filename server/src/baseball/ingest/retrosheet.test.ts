// Los Athletics (24-dic): Retrosheet les cambió el código de OAK a ATH en 2025. La app los tenía como dos
// equipos, sin ninguno de sus partidos de casa de 2025, y el feed de la MLB y las cuotas los llaman OAK.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import '../../test/setup.ts';

const { getDb } = await import('../../db.ts');
const { ingestRetrosheet, parseEventFile } = await import('./retrosheet.ts');

const partido = (casa: string, fuera: string, dia: string): string =>
  [
    `id,${casa}2025${dia.replace('/', '')}0`, 'version,2', `info,visteam,${fuera}`, `info,hometeam,${casa}`, 'info,site,SAC01', `info,date,2025/${dia}`, 'info,number,0',
    'start,visi001,"Pitcher Visitante",0,0,1', 'start,loca001,"Pitcher Local",1,0,1', 'play,1,1,bate001,??,,HR',
    ...Array.from({ length: 60 }, () => 'play,2,0,bate002,??,,K'),
  ].join('\n');

const real = globalThis.fetch;
const pedidos: string[] = [];
before(() => {
  globalThis.fetch = (async (u: string | URL) => {
    const fichero = String(u).split('/').pop()!;
    pedidos.push(fichero);
    if (fichero === '2025ATH.EVA') return new Response(partido('ATH', 'BOS', '04/10'));
    if (fichero === '2025BOS.EVA') return new Response(partido('BOS', 'ATH', '05/10'));
    return new Response('', { status: 404 });
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = real;
});

test('los Athletics son un solo equipo: su fichero de casa se pide con el código nuevo y se guarda con el de siempre', async () => {
  const db = getDb();
  // Lo que dejó una versión anterior: el partido de Boston con el código nuevo, y el mismo ya guardado por el feed.
  const meter = db.prepare("INSERT INTO bsb_games (league, season, game_date, game_number, home_id, away_id, home_runs, away_runs) VALUES ('mlb', 2025, ?, 0, ?, ?, 1, 0)");
  db.exec("INSERT INTO bsb_teams (id, league, name) VALUES ('ATH', 'mlb', 'ATH'), ('OAK', 'mlb', 'Oakland Athletics'), ('BOS', 'mlb', 'Boston Red Sox'), ('SEA', 'mlb', 'Seattle Mariners')");
  meter.run('20250510', 'BOS', 'ATH');
  meter.run('20250510', 'BOS', 'OAK');
  meter.run('20250601', 'SEA', 'ATH');

  await ingestRetrosheet([2025]);
  assert.ok(pedidos.includes('2025ATH.EVA'), 'el fichero de casa');
  const filas = db.prepare('SELECT game_date AS d, home_id AS h, away_id AS a FROM bsb_games ORDER BY game_date').all().map((x) => Object.values(x).join(' '));
  assert.deepEqual(filas, ['20250410 OAK BOS', '20250510 BOS OAK', '20250601 SEA OAK']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bsb_teams WHERE id = 'ATH'").get()!.n, 0);
});

test('hasta 2024 el fichero sigue siendo el de Oakland', async () => {
  pedidos.length = 0;
  await assert.rejects(() => ingestRetrosheet([2024]), /ningún partido/); // la red de mentira no tiene 2024
  assert.ok(pedidos.includes('2024OAK.EVA'));
  assert.ok(!pedidos.includes('2024ATH.EVA'));
  assert.equal(parseEventFile(partido('ATH', 'BOS', '04/10'))[0].home, 'OAK');
});

test('cuando Retrosheet publica un partido que ya trajo el feed de la MLB, manda Retrosheet (revisión de data-guardian)', async () => {
  const db = getDb();
  db.exec('DELETE FROM bsb_games');
  db.prepare("INSERT INTO bsb_games (league, season, game_date, game_number, home_id, away_id, home_runs, away_runs, home_sp, away_sp, site) VALUES ('mlb', 2025, '20250510', 0, 'BOS', 'OAK', 9, 9, 'mlb1', 'mlb2', 'Fenway Park')").run();
  await ingestRetrosheet([2025]);
  assert.deepEqual({ ...db.prepare("SELECT home_runs AS h, away_runs AS a, home_sp AS hs, away_sp AS vs, site FROM bsb_games WHERE game_date = '20250510'").get() }, { h: 1, a: 0, hs: 'loca001', vs: 'visi001', site: 'SAC01' });
});

test('el lanzador del feed que se queda sin partidos deja de contar en la rotación', async () => {
  const db = getDb();
  db.exec("DELETE FROM bsb_games; INSERT OR REPLACE INTO bsb_pitchers (id, league, name, team_id, starts, rating) VALUES ('mlb1', 'mlb', 'Pitcher Local', 'BOS', 33, 1.12), ('mlb9', 'mlb', 'Sigue En El Feed', 'SEA', 12, 1)");
  const meter = db.prepare("INSERT INTO bsb_games (league, season, game_date, game_number, home_id, away_id, home_runs, away_runs, home_sp, away_sp) VALUES ('mlb', ?, ?, 0, ?, ?, 9, 8, ?, NULL)");
  meter.run(2025, '20250510', 'BOS', 'OAK', 'mlb1');
  meter.run(2026, '20260510', 'SEA', 'OAK', 'mlb9');
  await ingestRetrosheet([2025]);
  const salidas = Object.fromEntries(db.prepare("SELECT id, starts FROM bsb_pitchers WHERE id LIKE 'mlb%'").all().map((x) => [x.id, x.starts]));
  assert.deepEqual(salidas, { mlb1: 0, mlb9: 12 });
});
