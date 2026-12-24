// EL FALLO (24-dic, revisión de la base a 1,25 GB): la copia diaria corría dentro del servidor, que tiene un
// solo hilo. Durante 156 s no contestaba nada, tampoco a la orden de parar: a los 20 s se le mataba a la
// fuerza y quedaban 2,2 GB sin dueño en el temporal. La simulación de temporadas, otros 31-38 s al día.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import '../test/setup.ts';
import { ROOT } from '../config.ts';

const { correrGuion, guionesVivos, pararGuiones } = await import('./proceso.ts');
const { copiaProgramada } = await import('./trabajosPesados.ts');
const { setMeta, getDb } = await import('../db.ts');
const { copiasLocales, limpiarRestosDeCopia } = await import('../db/backup.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guiones-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const guion = (nombre: string, cuerpo: string) => {
  const f = path.join(dir, nombre);
  fs.writeFileSync(f, cuerpo);
  return f;
};

test('un trabajo de mucho cálculo en otro proceso no para el servidor, y sus líneas llegan al registro', async () => {
  const g = guion('pesado.ts', "const t: number = Date.now(); while (Date.now() - t < 700); console.log('listo');");
  const lineas: string[] = [];
  const retraso = monitorEventLoopDelay({ resolution: 5 });
  retraso.enable();
  await correrGuion(g, { log: (m) => lineas.push(m) });
  retraso.disable();
  assert.ok(retraso.max / 1e6 < 300, `parado ${Math.round(retraso.max / 1e6)} ms`);
  assert.deepEqual(lineas, ['listo']);
  assert.equal(guionesVivos(), 0);
});

test('si el guion falla, el trabajo falla con su motivo', async () => {
  await assert.rejects(correrGuion(guion('mal.ts', "console.error('\\x1b[31m✗ no cabe la copia\\x1b[0m'); process.exit(1);")), /no cabe la copia/);
});

test('parar el servidor para también al hijo, sin esperar a que termine', async () => {
  const p = correrGuion(guion('largo.ts', 'setInterval(() => {}, 1000);'));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(guionesVivos(), 1);
  const t = Date.now();
  pararGuiones();
  await assert.rejects(p, /parado/);
  assert.ok(Date.now() - t < 3000);
});

test('la copia programada se hace en otro proceso, de verdad, y con una reciente no hace nada', async () => {
  getDb();
  const lineas: string[] = [];
  const r = await copiaProgramada((m) => lineas.push(m), 24);
  assert.equal(r.hecha, true);
  assert.equal(copiasLocales().length, 1);
  const filas = getDb().prepare("SELECT status FROM ingestion_runs WHERE source = 'backup'").all() as { status: string }[];
  assert.deepEqual(filas.map((f) => f.status), ['ok'], 'una sola fila en el registro de ejecuciones');
  assert.equal((await copiaProgramada((m) => lineas.push(m), 24)).hecha, false);
  assert.equal(copiasLocales().length, 1);
  setMeta('backup:last_at', new Date(Date.now() - 30 * 3_600_000).toISOString());
});

test('el servidor lanza la copia y la simulación fuera de su hilo', () => {
  const s = fs.readFileSync(path.join(ROOT, 'server', 'src', 'index.ts'), 'utf8');
  assert.doesNotMatch(s, /hacerCopia\(|cicloSimulacion\(/);
});

test('los restos de una copia cortada se quitan (la carpeta, en cuanto su proceso no existe); nunca una copia ni lo de otro en marcha', () => {
  const copias = path.join(dir, 'copias');
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(copias);
  const mio = `verificar-restauracion-${process.pid}-abcdef`;
  for (const d of ['verificar-restauracion-viejo1', 'verificar-restauracion-999999999-abcdef', mio, 'otra-cosa']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
  const viejo = ['ledger-2026-12-01T00-00-00.db', 'ledger-2026-12-02T00-00-00.db.99-abcd1234.parcial', 'ledger-2026-12-02T00-00-00.db.99-abcd1234.parcial-journal', 'ledger-2026-12-03T00-00-00.db.sin-verificar', 'mio.parcial'];
  const nuevo = 'ledger-2026-12-24T00-00-00.db.77-abcd1234.parcial';
  for (const f of [...viejo, nuevo]) fs.writeFileSync(path.join(copias, f), 'x');
  const hace2dias = new Date(Date.now() - 48 * 3_600_000);
  for (const f of viejo) fs.utimesSync(path.join(copias, f), hace2dias, hace2dias);
  for (const d of ['verificar-restauracion-viejo1', 'otra-cosa']) fs.utimesSync(path.join(tmp, d), hace2dias, hace2dias);
  assert.equal(limpiarRestosDeCopia(copias, tmp), 4);
  assert.deepEqual(fs.readdirSync(copias).sort(), ['ledger-2026-12-01T00-00-00.db', 'ledger-2026-12-03T00-00-00.db.sin-verificar', nuevo, 'mio.parcial']);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['otra-cosa', mio]);
});

test('el motivo de un guion que lanza es su error, no la versión de Node (revisión data-guardian)', async () => {
  await assert.rejects(correrGuion(guion('lanza.ts', "throw new Error('database is locked');")), /lanza\.ts: Error: database is locked/);
});

test('una copia que falla sigue avisando por los canales de fuera: el proceso no se corta antes de enviar', () => {
  const s = fs.readFileSync(path.join(ROOT, 'server', 'src', 'scripts', 'backup.ts'), 'utf8');
  assert.doesNotMatch(s, /process\.exit\(1\)/);
  assert.match(s, /process\.exitCode = 1/);
});
