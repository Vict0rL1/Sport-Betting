// 24-dic: con la MLB Stats API sin un solo partido utilizable, la pasada avisaba por consola y acababa «ok».
// Nadie se enteró en toda la temporada de 2026. Aquí corre el script de verdad, en su proceso, con la red
// simulada y el reloj fijado, y se mira lo que ve quien lo lanza: el código de salida e ingestion_runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../../test/setup.ts';

const SERVIDOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Un fichero de Retrosheet con un partido: Yankees 1, Red Sox 0. */
const archivo = (anio: number) => [
  `id,NYA${anio}09010`, 'info,visteam,BOS', 'info,hometeam,NYA', `info,date,${anio}/09/01`, 'info,number,0', 'info,site,NYC21',
  'start,belob001,"Brayan Bello",0,0,1', 'start,coleg001,"Gerrit Cole",1,0,1', 'play,1,1,judga001,00,X,HR/7',
  ...Array.from({ length: 60 }, () => 'play,2,0,dever001,00,X,NP'),
].join('\n');

const juego = (fecha: string, estado: string, equipos: [unknown, unknown], extra = {}) => ({
  officialDate: fecha, gameNumber: 1, doubleHeader: 'N', status: { abstractGameState: estado, ...extra },
  teams: { home: { score: 5, team: equipos[0] }, away: { score: 3, team: equipos[1] } },
});
const BUENOS: [unknown, unknown] = [{ id: 147, name: 'New York Yankees' }, { id: 111, name: 'Boston Red Sox' }];
/** Sin nada que identifique al equipo: ni id conocido ni abreviatura. */
const ILEGIBLES: [unknown, unknown] = [{ name: 'New York Yankees' }, { name: 'Boston Red Sox' }];

/** `mlb`: los partidos que da la fuente en curso, por temporada; un número es un error HTTP. `archivada`: la última de Retrosheet. */
function correr(ahora: string, mlb: Record<string, unknown[] | number>, archivada = 2026) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsb-update-'));
  const previa = path.join(dir, 'red.mjs');
  fs.writeFileSync(previa, `
    const R = Date, AHORA = R.parse(${JSON.stringify(ahora)});
    globalThis.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(AHORA); } static now() { return AHORA; } };
    const mlb = ${JSON.stringify(mlb)};
    globalThis.fetch = async (u) => {
      u = String(u);
      if (u.endsWith('/${archivada}NYA.EVA')) return new Response(${JSON.stringify(archivo(archivada))});
      if (!u.includes('statsapi')) return new Response('no', { status: 404 });
      const games = mlb[new URL(u).searchParams.get('season')] ?? [];
      return typeof games === 'number' ? new Response('no', { status: games }) : Response.json({ dates: games.length ? [{ games }] : [] });
    };`);
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(previa).href, 'src/baseball/scripts/updateData.ts', '--seasons', '2', '--skip-odds'], {
    cwd: SERVIDOR, encoding: 'utf8', env: { ...process.env, DATA_DIR: dir, BACKUP_DIR: path.join(dir, 'backups') },
  });
  const leer = <T>(sql: string): T[] => {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.db'))) {
      const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
      try { return db.prepare(sql).all() as T[]; } catch { /* la tabla vive en la otra base */ } finally { db.close(); }
    }
    throw new Error(`nadie tiene: ${sql}`);
  };
  try {
    const [run] = leer<{ status: string; error: string | null; detail: string | null }>("SELECT status, error, detail FROM ingestion_runs WHERE source = 'update-data:bsb'");
    return { codigo: r.status, salida: r.stdout + r.stderr, run, ratings: leer<{ n: number }>('SELECT COUNT(*) AS n FROM bsb_team_ratings')[0].n };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('con la temporada empezada y nada utilizable, la pasada falla a la vista, pero antes rehace los ratings', () => {
  const r = correr('2027-04-20T12:00:00Z', { 2027: [juego('2027-04-10', 'Final', ILEGIBLES)] });
  assert.equal(r.codigo, 1, r.salida);
  assert.equal(r.run.status, 'error');
  assert.match(r.run.error ?? '', /2027.*ningún partido/);
  assert.equal(r.ratings, 2, 'los ratings salen igual de lo que hay');
});

test('una apertura adelantada también cuenta como temporada empezada (en 2025, el 18 de marzo)', () => {
  const r = correr('2027-03-21T12:00:00Z', { 2027: [juego('2027-03-18', 'Final', ILEGIBLES), juego('2027-03-26', 'Preview', BUENOS)] });
  assert.equal(r.codigo, 1, r.salida);
  assert.equal(r.run.status, 'error');
});

test('con la temporada empezada, una fuente que no contesta o que viene vacía también es un fallo', () => {
  for (const mlb of [{ 2027: 503 }, { 2027: [] }]) {
    const r = correr('2027-06-01T12:00:00Z', mlb);
    assert.equal(r.codigo, 1, r.salida);
    assert.equal(r.run.status, 'error');
  }
});

test('antes del primer partido y en el parón no falla: sale bien y deja dicho lo que faltó', () => {
  const casos: [string, Record<string, unknown[] | number>, number?][] = [
    ['2027-03-10T12:00:00Z', { 2027: [juego('2027-03-26', 'Preview', BUENOS)] }],
    // La fecha de siempre ya pasó, pero el calendario de este año empieza más tarde (como en 2022, el 7 de abril).
    ['2027-04-01T12:00:00Z', { 2027: [juego('2027-04-07', 'Preview', BUENOS)] }],
    // Lo único que consta como terminado se aplazó por lluvia: no es un partido que falte.
    ['2027-03-27T12:00:00Z', { 2027: [juego('2027-03-26', 'Final', BUENOS, { detailedState: 'Postponed' })].map((g) => ({ ...g, teams: { home: { team: BUENOS[0] }, away: { team: BUENOS[1] } } })) }],
    // El parón: la temporada acabó y Retrosheet todavía no la ha publicado.
    ['2026-12-24T12:00:00Z', { 2026: 503 }, 2025],
    ['2027-01-15T12:00:00Z', { 2027: [] }],
  ];
  for (const [ahora, mlb, archivada] of casos) {
    const r = correr(ahora, mlb, archivada);
    assert.equal(r.codigo, 0, `${ahora}: ${r.salida}`);
    assert.equal(r.run.status, 'ok', ahora);
    assert.match(r.run.detail ?? '', new RegExp(`MLB ${ahora.slice(0, 4)}`), ahora);
  }
});

test('partidos terminados que no se saben guardar son un fallo en cualquier mes: la temporada entera faltaría sin decirlo', () => {
  const r = correr('2026-12-24T12:00:00Z', { 2026: [juego('2026-04-10', 'Final', ILEGIBLES)] }, 2025);
  assert.equal(r.codigo, 1, r.salida);
  assert.equal(r.run.status, 'error');
  assert.equal(r.ratings, 2);
});

test('con la fuente sana, los partidos entran y la pasada queda bien', () => {
  const r = correr('2027-04-20T12:00:00Z', { 2027: [juego('2027-04-10', 'Final', BUENOS)] });
  assert.equal(r.codigo, 0, r.salida);
  assert.equal(r.run.status, 'ok');
  assert.match(r.salida, /2027: 1 partidos terminados/);
});
