// La copia del libro mayor: un fichero aparte, íntegro, con las mismas filas; la restauración
// aparta la actual antes de pisar nada; la firma S3 es determinista y no sale a la red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import '../test/setup.ts';

const { getDb } = await import('../db.ts');
const { hacerCopia, copiasLocales, ultimaCopia, restaurarCopia, verificarRestauracion, COPIAS_LOCALES } = await import('./backup.ts');
const { configS3, firmarPut } = await import('./s3.ts');
const { TABLAS_LEDGER } = await import('./tables.ts');

test('hacerCopia: un ledger-<fecha>.db íntegro, solo con tablas del libro mayor y con las mismas filas; se anota la fecha', async () => {
  const db = getDb();
  db.exec("INSERT INTO alerts (created_at, type, severity, title, body) VALUES ('2026-10-01T00:00:00Z', 'x', 'info', 't', 'b'), ('2026-10-02T00:00:00Z', 'y', 'aviso', 't2', 'b2')");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copias-'));
  const ahora = new Date('2026-10-07T04:10:00Z');
  const c = await hacerCopia({ dir, ahora, subir: false });
  assert.ok(c.fichero.endsWith('ledger-2026-10-07T04-10-00.db'));
  assert.equal(c.integridad, 'ok');
  assert.ok(c.bytes > 0);
  assert.equal(c.s3, undefined, 'sin credenciales no se intenta subir');
  const copia = new DatabaseSync(c.fichero, { readOnly: true });
  const tablas = new Set((copia.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name));
  for (const t of ['paper_bets', 'prediction_log', 'odds_snapshots', 'alerts', 'settings']) assert.ok(tablas.has(t), `${t} en la copia`);
  for (const t of ['fb_matches', 'matches', 'players', 'meta']) assert.ok(!tablas.has(t), `${t} NO va en la copia: es historia`);
  for (const t of tablas) assert.ok(TABLAS_LEDGER.includes(t) || t === 'schema_version', `${t} es del libro mayor`);
  assert.equal((copia.prepare('SELECT COUNT(*) AS n FROM alerts').get() as { n: number }).n, 2);
  copia.close();
  assert.deepEqual(ultimaCopia(), { cuando: ahora.toISOString(), fichero: c.fichero });
  assert.equal(copiasLocales(dir).length, 1);
});

test('rotación: nunca más de COPIAS_LOCALES ficheros, y se van los más viejos', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copias-'));
  for (let i = 0; i < COPIAS_LOCALES + 3; i++) {
    const c = await hacerCopia({ dir, ahora: new Date(Date.UTC(2026, 0, 1 + i)), subir: false });
    // mtime creciente a mano: en el mismo segundo el orden sería ambiguo.
    fs.utimesSync(c.fichero, new Date(Date.UTC(2026, 0, 1 + i)), new Date(Date.UTC(2026, 0, 1 + i)));
  }
  const quedan = copiasLocales(dir);
  assert.equal(quedan.length, COPIAS_LOCALES);
  assert.ok(quedan.every((c) => !c.fichero.includes('2026-01-01') && !c.fichero.includes('2026-01-02') && !c.fichero.includes('2026-01-03')), 'las tres primeras se fueron');
});

test('restaurarCopia: exige integridad y pinta de libro mayor, aparta el destino actual y copia', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurar-'));
  const c = await hacerCopia({ dir, ahora: new Date('2026-10-07T05:00:00Z'), subir: false });
  const destino = path.join(dir, 'ledger.db');
  fs.writeFileSync(destino, 'lo que había');
  fs.writeFileSync(`${destino}-wal`, 'wal viejo');
  const r = restaurarCopia(c.fichero, { destino, ahora: new Date('2026-10-07T06:00:00Z') });
  assert.equal(r.destino, destino);
  assert.ok(r.apartado && fs.existsSync(r.apartado) && fs.readFileSync(r.apartado, 'utf8') === 'lo que había', 'lo anterior se apartó entero');
  assert.ok(!fs.existsSync(`${destino}-wal`), 'el WAL del fichero viejo no puede quedarse: pertenecía a otra base');
  const abierta = new DatabaseSync(destino, { readOnly: true });
  assert.equal((abierta.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  abierta.close();
  // Un fichero que no es un libro mayor se rechaza antes de tocar nada.
  const otra = path.join(dir, 'otra.db');
  const o = new DatabaseSync(otra);
  o.exec('CREATE TABLE x (n)');
  o.close();
  assert.throws(() => restaurarCopia(otra, { destino }), /no parece un libro mayor/);
  assert.throws(() => restaurarCopia(path.join(dir, 'no-existe.db'), { destino }), /No existe/);
});

test('S3: sin las tres variables no hay configuración; la firma SigV4 es determinista y lleva lo que AWS exige', () => {
  assert.equal(configS3({} as NodeJS.ProcessEnv), null);
  assert.equal(configS3({ BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY: 'a' } as NodeJS.ProcessEnv), null);
  const c = configS3({ BACKUP_S3_BUCKET: 'copias', BACKUP_S3_ACCESS_KEY: 'AKIAEXAMPLE', BACKUP_S3_SECRET_KEY: 'secreto', BACKUP_S3_REGION: 'eu-west-1' } as NodeJS.ProcessEnv)!;
  assert.equal(c.endpoint, 'https://s3.eu-west-1.amazonaws.com');
  const r2 = configS3({ BACKUP_S3_BUCKET: 'copias', BACKUP_S3_ACCESS_KEY: 'a', BACKUP_S3_SECRET_KEY: 's', BACKUP_S3_ENDPOINT: 'https://cuenta.r2.cloudflarestorage.com/' } as NodeJS.ProcessEnv)!;
  assert.equal(r2.endpoint, 'https://cuenta.r2.cloudflarestorage.com', 'sin barra final');
  const cuando = new Date('2026-10-07T00:11:22Z');
  const a = firmarPut(c, 'ledger/ledger-2026.db', Buffer.from('hola'), cuando);
  const b = firmarPut(c, 'ledger/ledger-2026.db', Buffer.from('hola'), cuando);
  assert.deepEqual(a, b, 'misma entrada, misma firma');
  assert.equal(a.url, 'https://s3.eu-west-1.amazonaws.com/copias/ledger/ledger-2026.db');
  assert.equal(a.headers['x-amz-date'], '20261007T001122Z');
  assert.match(a.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261007\/eu-west-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  assert.equal(a.headers['x-amz-content-sha256'].length, 64);
  const distinta = firmarPut(c, 'ledger/ledger-2026.db', Buffer.from('adiós'), cuando);
  assert.notEqual(distinta.headers.authorization, a.headers.authorization, 'otro cuerpo, otra firma');
  assert.ok(!('host' in a.headers), 'host lo pone fetch');
});

// Tercera revisión de data-guardian (12 de octubre).
test('restaurar dos veces en el mismo segundo no pisa el primer libro apartado', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurar-2-'));
  const c = await hacerCopia({ dir, ahora: new Date('2026-10-07T05:00:00Z'), subir: false });
  const destino = path.join(dir, 'ledger.db');
  const ahora = new Date('2026-10-07T06:00:00Z');
  fs.copyFileSync(c.fichero, destino);
  const d = new DatabaseSync(destino);
  d.exec("CREATE TABLE el_libro_real (v TEXT); INSERT INTO el_libro_real VALUES ('EL-LIBRO-REAL')");
  d.close();
  const a = restaurarCopia(c.fichero, { destino, ahora });
  const b = restaurarCopia(c.fichero, { destino, ahora });
  assert.notEqual(a.apartado, b.apartado);
  const primero = new DatabaseSync(a.apartado!, { readOnly: true });
  assert.equal((primero.prepare('SELECT v FROM el_libro_real').get() as { v: string }).v, 'EL-LIBRO-REAL');
  primero.close();
  fs.rmSync(dir, { recursive: true });
});

test('si la restauración falla después de apartar un ledger.db vacío y su WAL, el error lo dice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurar-falla-'));
  const c = await hacerCopia({ dir, ahora: new Date('2026-10-07T05:00:00Z'), subir: false });
  const destino = path.join(dir, 'ledger.db');
  fs.writeFileSync(destino, '');
  fs.writeFileSync(`${destino}-wal`, 'commits sin volcar');
  fs.mkdirSync(`${destino}.restaurando`); // el temporal no se puede escribir: falla a mitad
  assert.throws(
    () => restaurarCopia(c.fichero, { destino, ahora: new Date('2026-10-07T06:00:00Z') }),
    (e: Error) => /ledger\.db-wal\.huerfano-/.test(e.message) && /ledger\.db\.vacio-/.test(e.message),
  );
  fs.rmSync(dir, { recursive: true });
});

// Lote H, H1: una copia a medias no puede parecer una copia buena.
test('H1: escribirCopiaAtomica no deja nada con el nombre de la copia si la escritura falla a mitad o no es una base', async () => {
  const { escribirCopiaAtomica } = await import('./backup.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-atomica-'));
  const destino = path.join(dir, 'ledger-2026-10-12T10-00-00.db');
  assert.throws(() =>
    escribirCopiaAtomica(destino, (temporal) => {
      fs.writeFileSync(temporal, 'SQLite format 3\0 a medias');
      throw new Error('corte a mitad');
    }),
  /corte a mitad/);
  assert.equal(fs.existsSync(destino), false, 'tras un fallo a mitad');
  assert.throws(() => escribirCopiaAtomica(destino, (temporal) => fs.writeFileSync(temporal, 'no soy una base')), /descartada/);
  assert.equal(fs.existsSync(destino), false, 'con algo que no es una base');
  assert.deepEqual(copiasLocales(dir), [], 'nada que la rotación o restore puedan tomar por copia');
  fs.rmSync(dir, { recursive: true });
});

test('H1: dos copias en el mismo segundo son dos copias íntegras', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-segundo-'));
  const ahora = new Date('2026-10-12T10:00:00Z');
  const a = await hacerCopia({ dir, ahora, subir: false });
  const b = await hacerCopia({ dir, ahora, subir: false });
  assert.notEqual(a.fichero, b.fichero);
  assert.equal(copiasLocales(dir).length, 2);
  for (const c of [a, b]) assert.equal(c.integridad, 'ok');
  fs.rmSync(dir, { recursive: true });
});

// Revisión de data-guardian al lote H: dos escritores del mismo nombre a la vez (la copia programada
// y `npm run backup` en el mismo segundo) compartían el temporal, y una base vacía pasaba integrity_check.
const baseConMarca = (fichero: string, marca: string) => {
  const d = new DatabaseSync(fichero);
  d.exec(`CREATE TABLE paper_bets (x); CREATE TABLE prediction_log (x); CREATE TABLE marca (v TEXT); INSERT INTO marca VALUES ('${marca}')`);
  d.close();
};
const marcaDe = (fichero: string) => {
  const d = new DatabaseSync(fichero, { readOnly: true });
  const v = (d.prepare('SELECT v FROM marca').get() as { v: string }).v;
  d.close();
  return v;
};

test('H1: dos escritores con el mismo nombre a la vez publican los dos, cada uno lo suyo, sin pisarse', async () => {
  const { escribirCopiaAtomica } = await import('./backup.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-dos-'));
  const destino = path.join(dir, 'ledger-2026-10-12T10-00-00.db');
  let interior: { fichero: string } | null = null;
  const exterior = escribirCopiaAtomica(destino, (temporal) => {
    baseConMarca(temporal, 'A');
    // El otro escritor empieza y acaba mientras el primero aún no ha publicado.
    interior = escribirCopiaAtomica(destino, (t) => baseConMarca(t, 'B'));
  });
  assert.ok(interior);
  const b = interior as { fichero: string };
  assert.notEqual(exterior.fichero, b.fichero);
  assert.equal(marcaDe(exterior.fichero), 'A');
  assert.equal(marcaDe(b.fichero), 'B');
  assert.equal(copiasLocales(dir).length, 2);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.parcial')), [], 'ningún temporal suelto');
  fs.rmSync(dir, { recursive: true });
});

test('H1: una base vacía, o sin las tablas del libro mayor, tampoco es una copia', async () => {
  const { escribirCopiaAtomica } = await import('./backup.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-vacia-'));
  const destino = path.join(dir, 'ledger-2026-10-12T10-00-00.db');
  assert.throws(() => escribirCopiaAtomica(destino, (t) => fs.writeFileSync(t, '')), /descartada/);
  assert.throws(
    () =>
      escribirCopiaAtomica(destino, (t) => {
        const d = new DatabaseSync(t);
        d.exec('CREATE TABLE x (n)');
        d.close();
      }),
    /descartada/,
  );
  assert.deepEqual(copiasLocales(dir), []);
  assert.deepEqual(fs.readdirSync(dir), [], 'ni copia ni temporal');
  fs.rmSync(dir, { recursive: true });
});

test('EL FALLO: una copia cortada durante la restauración de prueba quedaba con nombre de copia buena (varios reinicios seguidos echaban copias antiguas de la rotación)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-cortada-'));
  const vistas: string[][] = [];
  await hacerCopia({
    dir,
    subir: false,
    // En mitad de la verificación, la carpeta no puede tener nada con nombre de copia.
    verificar: (f) => {
      vistas.push(copiasLocales(dir).map((c) => c.fichero));
      return verificarRestauracion(f);
    },
  });
  assert.deepEqual(vistas, [[]]);
  assert.equal(copiasLocales(dir).length, 1, 'y al acabar, sí');
  // Si no se restaura igual, se aparta y no cuenta como copia.
  await assert.rejects(hacerCopia({ dir, subir: false, verificar: (f) => ({ fichero: f, tablas: 1, filas: 1, diferencias: [], error: 'no cuadra' }) }), /no cuadra.*apartada/);
  assert.equal(copiasLocales(dir).length, 1);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.sin-verificar')).length, 1);
  fs.rmSync(dir, { recursive: true });
});

test('la copia local queda anotada antes de subirla: una subida lenta que se corta no la da por no hecha (revisión data-guardian)', async (t) => {
  const { getMeta, setMeta } = await import('../db.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copia-s3-'));
  setMeta('backup:last_at', '');
  let anotada: string | null = null;
  t.mock.method(globalThis, 'fetch', async () => {
    anotada = getMeta('backup:last_at');
    throw new Error('sin red');
  });
  const ahora = new Date('2026-12-24T10:00:00Z');
  const c = await hacerCopia({ dir, ahora, entorno: { BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY: 'a', BACKUP_S3_SECRET_KEY: 's' } as NodeJS.ProcessEnv });
  assert.equal(c.s3?.subido, false);
  assert.equal(anotada, ahora.toISOString());
  fs.rmSync(dir, { recursive: true });
});
