// El candado de la carpeta de datos (data-guardian, 4-dic). Con la app siempre en marcha (npm run servicio),
// todas las defensas contra dos servidores sobre la misma base eran sondas a un puerto con 800 ms de
// paciencia, y el servidor abría y escribía la base ANTES de escuchar. Ahora el servidor toma un candado en
// la carpeta de datos antes de abrir nada, y restaurar también: el sistema lo suelta si el proceso muere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import '../test/setup.ts';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { tomarCandado } = await import('./candado.ts');
const { hacerCopia, restaurarCopia } = await import('./backup.ts');

/** Otro proceso intenta tomar el candado: 0 si lo consigue, 7 si no; con `morir`, sale sin soltarlo. */
function otroProceso(dir: string, morir = false): number {
  const codigo = `import { tomarCandado } from ${JSON.stringify(path.join(AQUI, 'candado.ts'))};
const c = tomarCandado(${JSON.stringify(dir)}, { esperaMs: 0 });
${morir ? 'process.exit(c ? 0 : 7);' : 'if (c) c.soltar(); process.exit(c ? 0 : 7);'}`;
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', codigo], { encoding: 'utf8', cwd: path.join(AQUI, '..', '..') });
  if (r.status !== 0 && r.status !== 7) throw new Error(r.stderr);
  return r.status;
}

test('mientras un proceso tiene el candado, otro no lo consigue; al soltarlo, sí', () => {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'candado-'));
  const c = tomarCandado(dir, { esperaMs: 0 });
  assert.ok(c, 'el primero lo consigue');
  assert.equal(otroProceso(dir), 7, 'el segundo no');
  c!.soltar();
  assert.equal(otroProceso(dir), 0, 'suelto, sí');
});

test('si el proceso que lo tenía muere sin soltarlo, el sistema lo libera', () => {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'candado-'));
  assert.equal(otroProceso(dir, true), 0);
  const c = tomarCandado(dir, { esperaMs: 0 });
  assert.ok(c);
  c!.soltar();
});

test('con espera, lo consigue en cuanto el otro proceso lo suelta (tsx watch reinicia así)', async () => {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'candado-'));
  const codigo = `import { tomarCandado } from ${JSON.stringify(path.join(AQUI, 'candado.ts'))};
const c = tomarCandado(${JSON.stringify(dir)}, { esperaMs: 0 });
console.log(c ? 'listo' : 'no');
setTimeout(() => process.exit(0), 600);`;
  const hijo = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', codigo], { cwd: path.join(AQUI, '..', '..') });
  const primera = await new Promise<string>((ok) => hijo.stdout.once('data', (d) => ok(String(d).trim())));
  assert.equal(primera, 'listo');
  assert.equal(tomarCandado(dir, { esperaMs: 0 }), null, 'sin espera, no');
  const c = tomarCandado(dir, { esperaMs: 10_000 });
  assert.ok(c, 'esperando, sí: el otro salió');
  c!.soltar();
});

// data-guardian (4-dic): CANDADO_ESPERA_MS no numérica dejaba la espera en NaN, y Atomics.wait(NaN)
// espera para siempre: el servidor ni escuchaba ni salía, y launchd no lo relanzaba.
test('una espera que no es un número no cuelga: no espera', () => {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'candado-'));
  const c = tomarCandado(dir, { esperaMs: 0 })!;
  try {
    const t0 = Date.now();
    assert.equal(tomarCandado(dir, { esperaMs: Number('abc') }), null);
    assert.ok(Date.now() - t0 < 2_000);
  } finally {
    c.soltar();
  }
});

test('restaurar no toca nada mientras la app tiene el candado de esa carpeta', async () => {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'restaurar-candado-'));
  const copia = await hacerCopia({ dir, ahora: new Date('2026-12-04T05:00:00Z'), subir: false });
  const destino = path.join(dir, 'ledger.db');
  fs.writeFileSync(destino, 'lo que había');
  const c = tomarCandado(dir, { esperaMs: 0 })!;
  try {
    assert.throws(() => restaurarCopia(copia.fichero, { destino }), /en marcha/);
    assert.equal(fs.readFileSync(destino, 'utf8'), 'lo que había', 'nada tocado');
  } finally {
    c.soltar();
  }
  const r = restaurarCopia(copia.fichero, { destino, ahora: new Date('2026-12-04T06:00:00Z') });
  assert.equal(r.destino, destino);
});
