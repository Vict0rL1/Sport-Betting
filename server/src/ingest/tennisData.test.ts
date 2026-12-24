// Fuente de tenis caída: el preflight lo dice con un mensaje claro, la ingesta no toca lo que
// hay, y envuelta en conRegistro queda como error en ingestion_runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../test/setup.ts';

const { preflightTennisData, ingestTennisData } = await import('./tennisData.ts');
const { conRegistro, ultimasEjecuciones } = await import('./runs.ts');
const { getDb } = await import('../db.ts');

test('preflightTennisData con 404 → ok:false y cómo arreglarlo a mano; con red caída, igual', async () => {
  simularFetch(async () => new Response('not found', { status: 404 }));
  const r = await preflightTennisData('wta', 2099);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.match(r.motivo, /2099/);
    assert.match(r.motivo, /wta-2099\.xlsx/);
    assert.match(r.motivo, /alldata\.php/);
  }
  simularFetch(async () => {
    throw new Error('ECONNRESET');
  });
  assert.equal((await preflightTennisData('atp', 2098)).ok, false);
  // Una respuesta 200 que no es un .xlsx (página de bloqueo) tampoco vale.
  simularFetch(async () => new Response('<html>bloqueado</html>'.repeat(100), { status: 200 }));
  assert.equal((await preflightTennisData('atp', 2097)).ok, false);
  simularFetch(null);
});

test('ingestTennisData con la fuente caída no borra ni añade nada, y conRegistro lo deja en error', async () => {
  const db = getDb();
  db.exec("INSERT OR IGNORE INTO players (id, tour, name, hand, country, birthdate) VALUES (1, 'atp', 'Uno', NULL, NULL, NULL), (2, 'atp', 'Dos', NULL, NULL, NULL)");
  db.exec("INSERT INTO matches (tour, tourney_id, tourney_name, tourney_date, surface, level, round, best_of, winner_id, loser_id, score) VALUES ('atp', 't1', 'Prueba', '20260101', 'Hard', 'A', 'F', 3, 1, 2, '6-4 6-4')");
  const antes = (db.prepare('SELECT COUNT(*) AS n FROM matches').get() as { n: number }).n;
  simularFetch(async () => new Response('no', { status: 404 }));
  const temporadas = await ingestTennisData('atp', { fromYear: 2096, toYear: 2097 });
  assert.deepEqual(temporadas, [], 'ninguna temporada');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM matches').get() as { n: number }).n, antes, 'intacto');
  await assert.rejects(
    conRegistro('update-data', async () => {
      const pf = await preflightTennisData('atp', 2097);
      if (!pf.ok) throw new Error(`Ninguna fuente de tenis responde. ${pf.motivo}`);
    }),
    /Ninguna fuente de tenis responde/,
  );
  const e = ultimasEjecuciones().find((x) => x.source === 'update-data')!;
  assert.equal(e.status, 'error');
  assert.match(e.error ?? '', /tennis-data\.co\.uk no sirvió/);
  simularFetch(null);
});

test('si SQLite ya deshizo la transacción, se ve el error de verdad y no «no transaction is active» (revisión data-guardian, tercera vuelta)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { MANUAL_DIR } = await import('./tennisData.ts');
  fs.mkdirSync(MANUAL_DIR, { recursive: true });
  const fichero = path.join(MANUAL_DIR, 'atp-2093.csv');
  fs.writeFileSync(fichero, ['Location,Tournament,Date,Series,Court,Surface,Round,Best of,Winner,Loser,WRank,LRank', 'Doha,Qatar Open,2093-01-05,ATP250,Outdoor,Hard,1st Round,3,Uno A.,Dos B.,10,20'].join('\n'));
  const db = getDb();
  db.exec("CREATE TEMP TRIGGER deshace_partidos BEFORE INSERT ON matches BEGIN SELECT RAISE(ROLLBACK, 'fallo con rollback'); END;");
  try {
    await assert.rejects(ingestTennisData('atp', { fromYear: 2093, toYear: 2093 }), /fallo con rollback/);
  } finally {
    db.exec('DROP TRIGGER deshace_partidos');
    fs.rmSync(fichero);
  }
});

test('el año en curso se vuelve a pedir en cada pasada; uno cerrado, una vez; y si falla se usa la copia (24-dic)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { RAW_DIR } = await import('../config.ts');
  const { temporadaTenisViva } = await import('./tennisData.ts');
  const cache = path.join(RAW_DIR, 'tennis-data-cache');
  const actual = new Date().getUTCFullYear();
  // Se mira que sea un .xlsx entero («PK», más de 1000 bytes y el final de un ZIP): el contenido no se lee aquí.
  const xlsx = (letra: string, n = 3000) => new Response('PK' + letra.repeat(n) + 'PK\x05\x06' + '\0'.repeat(18));
  const cortado = () => new Response('PK' + 'd'.repeat(2900)); // sin el final: más de la mitad de la copia
  const pedidas: string[] = [];
  let responder: () => Response | Promise<Response> = () => xlsx('a');
  let sinLimite = 0;
  simularFetch((url, init) => {
    if (!init?.signal) sinLimite++;
    pedidas.push(url.match(/(\d{4})\.xlsx$/)![1]);
    return responder();
  });
  const errores: string[] = [];
  const real = process.stderr.write;
  process.stderr.write = ((s: string | Uint8Array) => (errores.push(String(s)), true)) as typeof process.stderr.write;
  try {
    for (const y of [actual - 3, actual]) assert.equal((await preflightTennisData('wta', y)).ok, true);
    responder = () => xlsx('b');
    for (const y of [actual - 3, actual]) assert.equal((await preflightTennisData('wta', y)).ok, true);
    assert.deepEqual(pedidas, [actual - 3, actual, actual].map(String));
    assert.equal(sinLimite, 0, 'todas las peticiones llevan límite de tiempo');
    const copia = path.join(cache, `wta-${actual}.xlsx`);
    assert.equal(fs.readFileSync(copia, 'utf8').slice(0, 3), 'PKb', 'la del año en curso, renovada');
    assert.deepEqual(errores, []);
    for (const f of [() => new Response('no', { status: 503 }), () => new Response('<html>bloqueado</html>'.repeat(100)), () => xlsx('c', 1200), cortado, () => Promise.reject(new Error('ECONNRESET'))]) {
      responder = f;
      errores.length = 0;
      assert.deepEqual(await preflightTennisData('wta', actual), { ok: true, fichero: copia });
      assert.equal(fs.readFileSync(copia, 'utf8').slice(0, 3), 'PKb', 'la copia sigue intacta');
      assert.match(errores.join(''), /wta-\d{4}\.xlsx.*copia/);
    }
  } finally {
    process.stderr.write = real;
    simularFetch(null);
  }
  const vivas = (dia: string) => [2025, 2026, 2027].filter((y) => temporadaTenisViva(y, new Date(`${dia}T12:00:00Z`)));
  assert.deepEqual(vivas('2026-12-24'), [2026, 2027]);
  assert.deepEqual(vivas('2027-01-10'), [2026, 2027], 'en enero, también el año que acaba de cerrarse');
  assert.deepEqual(vivas('2027-02-01'), [2027]);
});
