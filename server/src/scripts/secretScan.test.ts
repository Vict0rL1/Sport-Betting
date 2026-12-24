// D16 (revisión del 8 de octubre): `secret-scan --staged` listaba lo preparado con
// `git diff --cached` pero leía el fichero del DISCO. Lo que se comprobaba no era lo que iba al
// commit: un secreto en el índice y ya borrado del disco (o un `git add -p` parcial) pasaba.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ESCANER = path.join(import.meta.dirname, '..', '..', '..', 'scripts', 'secret-scan.mjs');
// Armado por trozos: si estuviera entero en este fichero, el propio escáner lo cazaría aquí.
const SECRETO = ['APP_', 'PASSWORD', '=', 'frase-de-prueba-larga'].join('');

function git(dir: string, ...args: string[]) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

test('D16: --staged lee lo que va al commit (el índice), no el disco', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-scan-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'test');
  fs.writeFileSync(path.join(dir, 'config.txt'), `${SECRETO}\n`);
  git(dir, 'add', 'config.txt');
  // En el disco ya está limpio; en el índice, no.
  fs.writeFileSync(path.join(dir, 'config.txt'), 'APP_USER=victor\n');
  const r = spawnSync(process.execPath, [ESCANER, '--staged', '--json', '--root', dir], { encoding: 'utf8' });
  const salida = JSON.parse(r.stdout) as { hallazgos: { fichero: string; patron: string }[] };
  assert.deepEqual(salida.hallazgos.map((h) => h.fichero), ['config.txt'], 'el secreto del índice se encuentra');
  assert.equal(r.status, 1);
});

/** Un repositorio de usar y tirar con estos ficheros ya preparados para el commit. */
function repoCon(ficheros: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-scan-'));
  git(dir, 'init', '-q');
  for (const [nombre, contenido] of Object.entries(ficheros)) {
    fs.mkdirSync(path.dirname(path.join(dir, nombre)), { recursive: true });
    fs.writeFileSync(path.join(dir, nombre), contenido);
  }
  git(dir, 'add', '-A');
  return dir;
}

function escanear(dir: string, modo: '--staged' | '--tracked') {
  const r = spawnSync(process.execPath, [ESCANER, modo, '--json', '--root', dir], { encoding: 'utf8' });
  const { ficheros, hallazgos } = JSON.parse(r.stdout) as { ficheros: number; hallazgos: { fichero: string }[] };
  return { status: r.status, ficheros, con: hallazgos.map((h) => h.fichero).sort() };
}

// Revisión de seguridad (24-dic): git entrecomilla los nombres que no son ASCII («docs/a\303\261o.md»),
// el escáner no encontraba ese fichero y lo saltaba diciendo «sin secretos».
test('un nombre con tilde, ñ o espacios se lee igual que los demás, en --staged y en --tracked', () => {
  const dir = repoCon({ 'docs/año.md': `${SECRETO}\n`, 'docs/sesión de hoy.md': `${SECRETO}\n`, 'docs/normal.md': `${SECRETO}\n` });
  for (const modo of ['--staged', '--tracked'] as const) {
    const r = escanear(dir, modo);
    assert.deepEqual(r.con, ['docs/año.md', 'docs/normal.md', 'docs/sesión de hoy.md'].sort(), modo);
    assert.equal(r.status, 1, modo);
  }
});

test('un fichero rastreado que ya no está en el disco no es un error', () => {
  const dir = repoCon({ 'docs/año.md': 'nada\n', 'quitado.md': 'nada\n' });
  fs.rmSync(path.join(dir, 'quitado.md'));
  assert.deepEqual(escanear(dir, '--tracked'), { status: 0, ficheros: 2, con: [] });
});

// Por trozos, como SECRETO: 32 hex junto a su variable, en las formas en que se escribe una clave.
const HEX = 'c0ffee12'.repeat(4);
const CLAVES_JSON = [['{"apiKey"', `: "${HEX}"}`], ['{"ODDS_API_KEY"', `:"${HEX}"}`], ["{ 'apiKey'", ` : '${HEX}' }`]].map((t) => t.join(''));
const CLAVES_SIN_COMILLAS = [['ODDS_API_KEY', `=${HEX}`], ['apiKey', `: "${HEX}"`], ['odds_api_key', `=${HEX}`], ['oddsApiKey', `: "${HEX}"`]].map((t) => t.join(''));

test('una clave escrita en JSON (con comillas antes de los dos puntos) se encuentra', () => {
  const todas = [...CLAVES_JSON, ...CLAVES_SIN_COMILLAS];
  const dir = repoCon(Object.fromEntries(todas.map((t, i) => [`c${i}.json`, `${t}\n`])));
  const r = escanear(dir, '--staged');
  assert.deepEqual(r.con, todas.map((_, i) => `c${i}.json`));
  assert.equal(r.status, 1);
});

test('la regla de gitleaks (.gitleaks.toml) reconoce las mismas formas que el escáner propio', () => {
  const toml = fs.readFileSync(path.join(import.meta.dirname, '..', '..', '..', '.gitleaks.toml'), 'utf8');
  const regla = /id = "the-odds-api-key"[\s\S]*?regex = '''\(\?i\)([\s\S]*?)'''/.exec(toml)?.[1];
  assert.ok(regla, 'la regla de The Odds API está en el fichero');
  for (const t of [...CLAVES_JSON, ...CLAVES_SIN_COMILLAS]) assert.equal(new RegExp(regla, 'i').exec(t)?.[2], HEX, `secretGroup 2 de: ${t.replace(HEX, '…')}`);
});

test('un nombre que git leería como una etapa del índice («1:notas.json») no se salta', () => {
  const dir = repoCon({ '1:notas.json': `${CLAVES_JSON[0]}\n`, '0:x.json': `${CLAVES_JSON[0]}\n`, 'año ñ.json': `${CLAVES_JSON[0]}\n` });
  assert.equal(escanear(dir, '--staged').con.length, 3);
});

test('una contraseña en JSON o en YAML se encuentra como en un .env', () => {
  const frase = 'una-frase-secreta-larga';
  const formas = [['{"APP_', `PASSWORD": "${frase}"}`], ['APP_', `PASSWORD: ${frase}`], ['SMTP_', `PASS = ${frase}`], ['PROD_APP_', `PASSWORD=${frase}`], ['export STAGING_SMTP_', `PASS=${frase}`], ['  APP_', 'PASSWORD: "una frase secreta larga"'], ['  - "APP_', `PASSWORD": una,frase(secreta)larga`], ['APP_', `PASSWORD="una frase secreta larga"`], ['APP_', `PASSWORD="${frase}`]].map((t) => t.join(''));
  const dir = repoCon(Object.fromEntries(formas.map((t, i) => [`f${i}.txt`, `${t}\n`])));
  assert.equal(escanear(dir, '--staged').con.length, formas.length);
});

test('una referencia a otra variable no es una contraseña', () => {
  const formas = ['PASSWORD: ${APP_PASSWORD}', 'PASSWORD: ${APP_PASSWORD:?falta}', 'PASSWORD: "${{secrets.APP_PASSWORD}}"', 'PASSWORD: ${{ secrets.APP_PASSWORD }}', 'PASSWORD: configuracion.password,'].map((t) => `  APP_${t}`);
  const dir = repoCon(Object.fromEntries(formas.map((t, i) => [`f${i}.yml`, `${t}\n`])));
  assert.deepEqual(escanear(dir, '--staged').con, []);
});
