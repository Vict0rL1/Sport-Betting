// scripts/go-lib.mjs: lo que decide `npm run go` (24-dic). Con carpetas temporales y un npm inyectado; nunca
// se instala nada de verdad. El guion entero se prueba en go.test.ts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { horasDesdeEntorno } from '../ingest/scheduler.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'go-lib-'));
after(() => fs.rmSync(BASE, { recursive: true, force: true }));
const lib = (await import(path.join(REPO, 'scripts', 'go-lib.mjs'))) as {
  valorDelEnv: (texto: string, nombre: string) => string | null;
  tieneClaveCuotas: (texto: string) => boolean;
  horasDeResultados: (texto: string) => number;
  dependenciasEnteras: (root: string) => boolean;
  repararDependencias: (root: string) => boolean;
  motivoInstalar: (root: string) => 'primera' | 'incompletas' | 'sin-marca' | 'lock' | null;
  instalarDependencias: (root: string, o: { instalar: () => boolean; avisar?: (t: string) => void }) => { estado: string; error?: string };
  avisoDePull: (err: string, root: string) => { texto: string; arreglo: string } | null;
};

// ---------------------------------------------------------------------------
// El .env
// ---------------------------------------------------------------------------
test('la clave del .env: hay o no hay, igual que la vería la app (dotenv)', () => {
  const casos: [string, boolean][] = [
    ['ODDS_API_KEY=\nAUTO_REFRESH_MINUTES=0\n', false],
    ['ODDS_API_KEY=\n\n# comentario\n', false],
    ['ODDS_API_KEY=   \r\nPORT=1\r\n', false],
    ['ODDS_API_KEY=""\n', false],
    ['ODDS_API_KEY= # ponla aquí\n', false],
    ['# ODDS_API_KEY=abc\n', false],
    ['OTRA_ODDS_API_KEY=abc\n', false],
    ['', false],
    ['ODDS_API_KEY=abc\n', true],
    ['  export ODDS_API_KEY = "abc" # mía\n', true],
    ['THE_ODDS_API_KEY=abc\n', true],
    ['ODDS_API_KEY=\nTHE_ODDS_API_KEY=abc', true],
    ['ODDS_API_KEY=abc\nODDS_API_KEY=\n', false],
  ];
  for (const [texto, hay] of casos) {
    assert.equal(lib.tieneClaveCuotas(texto), hay, JSON.stringify(texto));
    const p = dotenv.parse(texto);
    assert.equal(!!(p.ODDS_API_KEY?.trim() || p.THE_ODDS_API_KEY?.trim()), hay, `dotenv: ${JSON.stringify(texto)}`);
  }
  assert.equal(lib.tieneClaveCuotas(fs.readFileSync(path.join(REPO, '.env.example'), 'utf8')), false, 'lo que copia npm run setup');
});

test('cada cuántas horas baja el servidor los resultados: lo mismo que decide el servidor', () => {
  for (const v of ['', '0', '6', '12', '1000', '-3', 'cada rato', '1.5']) {
    const texto = `RESULTS_REFRESH_HOURS=${v}\n`;
    assert.equal(lib.horasDeResultados(texto), horasDesdeEntorno(dotenv.parse(texto) as NodeJS.ProcessEnv), v);
  }
  assert.equal(lib.horasDeResultados(''), 6);
});

// ---------------------------------------------------------------------------
// Las dependencias
// ---------------------------------------------------------------------------
const lock = (v: string) =>
  JSON.stringify({ packages: { '': {}, server: {}, 'node_modules/@tennis/server': { resolved: 'server', link: true }, 'node_modules/paqa': { version: v }, 'node_modules/solo-mac': { version: '1.0.0', optional: true } } });
const en = (root: string, ...p: string[]) => path.join(root, ...p);

/** Lo que hace npm cuando termina: los paquetes, el enlace del workspace, .bin y, lo último, su registro. */
function npmBien(root: string): boolean {
  const v = (JSON.parse(fs.readFileSync(en(root, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> }).packages['node_modules/paqa'].version;
  fs.mkdirSync(en(root, 'node_modules', '@tennis'), { recursive: true });
  fs.mkdirSync(en(root, 'node_modules', '.bin'), { recursive: true });
  fs.mkdirSync(en(root, 'node_modules', 'paqa'), { recursive: true });
  fs.writeFileSync(en(root, 'node_modules', 'paqa', 'package.json'), JSON.stringify({ name: 'paqa', version: v }));
  fs.writeFileSync(en(root, 'node_modules', 'paqa', 'cli.js'), '#!/usr/bin/env node\n', { mode: 0o755 });
  for (const [a, b] of [['../../server', '@tennis/server'], ['../paqa/cli.js', '.bin/paqa']]) if (!fs.existsSync(en(root, 'node_modules', b))) fs.symlinkSync(a, en(root, 'node_modules', b));
  fs.copyFileSync(en(root, 'package-lock.json'), en(root, 'node_modules', '.package-lock.json'));
  return true;
}
/** Y cuando se corta: el viejo apartado, el nuevo a medias, y su registro sin tocar. */
function npmCortado(root: string): boolean {
  const paqa = en(root, 'node_modules', 'paqa');
  const apartado = en(root, 'node_modules', '.paqa-AAAAAAAA');
  if (fs.existsSync(apartado)) return false; // ENOTEMPTY: el resto de la vez anterior
  if (fs.existsSync(paqa)) fs.renameSync(paqa, apartado);
  fs.mkdirSync(paqa, { recursive: true });
  return false;
}
function carpeta(v: string): string {
  const root = fs.mkdtempSync(path.join(BASE, 'r-'));
  fs.mkdirSync(en(root, 'server'));
  fs.writeFileSync(en(root, 'server', 'package.json'), '{"name":"@tennis/server"}');
  fs.writeFileSync(en(root, 'package-lock.json'), lock(v));
  return root;
}
const instalada = (v: string) => {
  const root = carpeta(v);
  assert.equal(lib.instalarDependencias(root, { instalar: () => npmBien(root) }).estado, 'instaladas');
  assert.equal(lib.motivoInstalar(root), null);
  return root;
};
const copia = (root: string) => en(root, 'data', '.node_modules-anterior');
const version = (root: string) => (JSON.parse(fs.readFileSync(en(root, 'node_modules', 'paqa', 'package.json'), 'utf8')) as { version: string }).version;

test('si npm falla dos veces, vuelven las dependencias de antes con sus enlaces y permisos, y se reintenta otro día', () => {
  const root = instalada('1.0.0');
  fs.writeFileSync(en(root, 'package-lock.json'), lock('2.0.0'));
  assert.equal(lib.motivoInstalar(root), 'lock');
  let intentos = 0;
  const r = lib.instalarDependencias(root, {
    instalar: () => {
      intentos++;
      assert.ok(fs.existsSync(copia(root)), 'la copia está hecha antes de que npm toque nada');
      if (intentos === 2) assert.equal(fs.existsSync(en(root, 'node_modules')), false, 'el segundo intento, desde una carpeta limpia');
      return npmCortado(root);
    },
  });
  assert.deepEqual([r.estado, intentos], ['anteriores', 2]);
  assert.equal(version(root), '1.0.0');
  assert.deepEqual(fs.readdirSync(en(root, 'node_modules')).sort(), ['.bin', '.go-lock', '.package-lock.json', '@tennis', 'paqa'], 'sin restos apartados');
  assert.equal(fs.readlinkSync(en(root, 'node_modules', '@tennis', 'server')), '../../server');
  assert.equal(fs.readFileSync(en(root, 'node_modules', '@tennis', 'server', 'package.json'), 'utf8'), '{"name":"@tennis/server"}', 'el workspace se resuelve');
  assert.equal(fs.readlinkSync(en(root, 'node_modules', '.bin', 'paqa')), '../paqa/cli.js');
  assert.ok(fs.statSync(en(root, 'node_modules', '.bin', 'paqa')).mode & 0o100, 'sigue siendo ejecutable');
  assert.deepEqual(fs.readdirSync(en(root, 'data')), [], 'la copia ha vuelto a su sitio: no queda en data/');
  assert.equal(lib.motivoInstalar(root), 'lock', 'siguen siendo las de antes: el próximo go lo vuelve a intentar');
});

test('la ventana cerrada a medias: al volver, primero lo que había; y si solo faltaba algo nuevo, también', () => {
  for (const cortado of [
    npmCortado,
    // Solo se añadía un paquete: lo de antes parece entero, pero npm no llegó al final.
    (root: string) => {
      fs.mkdirSync(en(root, 'node_modules', 'a-medias'));
      return false;
    },
  ]) {
    const root = instalada('1.0.0');
    fs.writeFileSync(en(root, 'package-lock.json'), lock('2.0.0'));
    class VentanaCerrada extends Error {}
    assert.throws(() => lib.instalarDependencias(root, { instalar: () => { cortado(root); throw new VentanaCerrada(); } }), VentanaCerrada);
    assert.ok(fs.existsSync(copia(root)));
    assert.equal(lib.repararDependencias(root), true);
    assert.equal(version(root), '1.0.0');
    assert.deepEqual(fs.readdirSync(en(root, 'node_modules')).sort(), ['.bin', '.go-lock', '.package-lock.json', '@tennis', 'paqa']);
    assert.equal(fs.existsSync(copia(root)), false);
  }
});

test('una copia que sobra se borra y no pisa una instalación terminada después (a mano, por ejemplo)', () => {
  const root = instalada('1.0.0');
  fs.cpSync(en(root, 'node_modules'), copia(root), { recursive: true, verbatimSymlinks: true });
  const hace = new Date(Date.now() - 60_000);
  fs.utimesSync(copia(root), hace, hace);
  fs.writeFileSync(en(root, 'package-lock.json'), lock('2.0.0'));
  npmBien(root);
  assert.equal(lib.repararDependencias(root), false);
  assert.equal(version(root), '2.0.0');
  assert.equal(fs.existsSync(copia(root)), false);
});

test('una copia a medio hacer nunca se usa', () => {
  const root = instalada('1.0.0');
  fs.mkdirSync(`${copia(root)}.tmp`, { recursive: true });
  assert.equal(lib.repararDependencias(root), false);
  assert.equal(fs.existsSync(`${copia(root)}.tmp`), false);
  assert.equal(version(root), '1.0.0');
});

test('sin poder guardar la copia no se instala: node_modules ni se toca', () => {
  const root = instalada('1.0.0');
  fs.writeFileSync(en(root, 'package-lock.json'), lock('2.0.0'));
  // data/ no puede ser una carpeta: la copia falla (como con el disco lleno).
  fs.rmSync(en(root, 'data'), { recursive: true, force: true });
  fs.writeFileSync(en(root, 'data'), '');
  const r = lib.instalarDependencias(root, { instalar: () => assert.fail('no se llama a npm') });
  assert.equal(r.estado, 'sin-copia');
  assert.ok(r.error);
  assert.equal(version(root), '1.0.0');
});

test('un node_modules ya roto y sin copia: se instala, y si no se puede se dice que no hay nada que devolver', () => {
  const root = instalada('1.0.0');
  npmCortado(root);
  assert.equal(lib.motivoInstalar(root), 'incompletas', 'aunque el lock no haya cambiado');
  assert.equal(lib.instalarDependencias(root, { instalar: () => npmCortado(root) }).estado, 'fallo');
  let n = 0;
  assert.equal(lib.instalarDependencias(root, { instalar: () => (++n === 1 ? false : npmBien(root)) }).estado, 'instaladas');
  assert.equal(lib.motivoInstalar(root), null);
  assert.equal(lib.motivoInstalar(carpeta('1.0.0')), 'primera');
});

test('lo que había vuelve aunque npm lo tuviera mal apuntado (npm install --package-lock-only)', () => {
  const root = instalada('1.0.0');
  fs.writeFileSync(en(root, 'package-lock.json'), lock('2.0.0'));
  fs.writeFileSync(en(root, 'node_modules', '.package-lock.json'), lock('2.0.0'));
  assert.equal(lib.motivoInstalar(root), 'incompletas');
  assert.equal(lib.instalarDependencias(root, { instalar: () => npmCortado(root) }).estado, 'fallo', 'no se puede asegurar que estén enteras');
  assert.equal(version(root), '1.0.0', 'pero no se pierden');
});

test('el lock se compara por su contenido: la fecha no cuenta, y el que reescribe npm vale tanto como el del repo', () => {
  const root = carpeta('1.0.0');
  const delRepo = fs.readFileSync(en(root, 'package-lock.json'), 'utf8');
  lib.instalarDependencias(root, {
    instalar: () => {
      npmBien(root);
      fs.appendFileSync(en(root, 'package-lock.json'), '\n');
      return true;
    },
  });
  assert.equal(lib.motivoInstalar(root), null, 'el que ha dejado npm');
  fs.writeFileSync(en(root, 'package-lock.json'), delRepo);
  const luego = new Date(Date.now() + 60_000);
  fs.utimesSync(en(root, 'package-lock.json'), luego, luego);
  assert.equal(lib.motivoInstalar(root), null, 'devuelto por go, con fecha nueva');
  fs.writeFileSync(en(root, 'package-lock.json'), lock('2.0.0'));
  fs.utimesSync(en(root, 'package-lock.json'), new Date(0), new Date(0));
  assert.equal(lib.motivoInstalar(root), 'lock', 'otro contenido, aunque sea más viejo');
  // Instalado por un go anterior a esto, o a mano: no se sabe con qué lock. Se comprueba una vez.
  fs.rmSync(en(root, 'node_modules', '.go-lock'));
  assert.equal(lib.motivoInstalar(root), 'sin-marca');
});

test('las dependencias de este repositorio cuentan como enteras (si no, se instalaría en cada arranque)', { skip: !fs.existsSync(en(REPO, 'node_modules', '.package-lock.json')) }, () => {
  assert.equal(lib.dependenciasEnteras(REPO), true);
});

// ---------------------------------------------------------------------------
// El pull
// ---------------------------------------------------------------------------
test('sin seguir y cambiado a la vez: primero el que git no sabe apartar; otro fallo no es de ficheros', () => {
  const root = fs.mkdtempSync(path.join(BASE, 'pull-'));
  const cambiado = 'error: Your local changes to the following files would be overwritten by merge:\n\tREADME.md\nPlease commit your changes or stash them before you merge.\n';
  const sinSeguir = "error: The following untracked working tree files would be overwritten by merge:\n\tdocs/it's.md\n\tb.md\nPlease move or remove them before you merge.\nAborting\n";
  const a = lib.avisoDePull(cambiado + sinSeguir, root)!;
  assert.match(a.arreglo, /mv -- 'docs\/it'\\''s\.md' 'docs\/it'\\''s\.md\.mio' && mv -- 'b\.md' 'b\.md\.mio' && npm run go$/);
  assert.doesNotMatch(a.texto, /README/);
  assert.match(lib.avisoDePull(cambiado, root)!.arreglo, /git checkout -- 'README\.md'\n/);
  assert.equal(lib.avisoDePull("fatal: unable to access 'https://…': Could not resolve host: github.com", root), null);
  assert.equal(lib.avisoDePull('fatal: Not possible to fast-forward, aborting.', root), null);
});
