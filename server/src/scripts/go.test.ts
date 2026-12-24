// `npm run go` de punta a punta, en un clon de verdad con su origen local (24-dic). macOS, launchctl y npm son
// de mentira (test/macFalso.ts); git no. El npm de mentira rompe node_modules como lo vimos hacer al de verdad.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { macFalso, type MacFalso } from '../test/macFalso.ts';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RAMA = 'claude/tennis-prediction-app-jlhgxh';
const SERVICIO = ['http://127.0.0.1:7373/'];
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'go-tests-'));
after(() => fs.rmSync(BASE, { recursive: true, force: true }));

/**
 * El npm de mentira. `install` lee qué le toca de ~/npm-modo, una línea por intento:
 *   ok              instala lo que diga package-lock.json
 *   ok-reescribe    igual, y además reescribe package-lock.json (un npm de otra versión)
 *   falla           aparta el paquete viejo, no baja el nuevo y sale con error (el hallazgo)
 * Con un resto apartado de antes, falla siempre con ENOTEMPTY, como el de verdad.
 */
const NPM = `
if [ "$1" = install ]; then
  modo="$(head -1 "$HOME/npm-modo")"; tail -n +2 "$HOME/npm-modo" > "$HOME/npm-modo.t"; mv "$HOME/npm-modo.t" "$HOME/npm-modo"
  if [ -d node_modules/.paqa-AAAAAAAA ]; then echo "npm error ENOTEMPTY: directory not empty" >&2; exit 1; fi
  if [ "$modo" = falla ] || [ -z "$modo" ]; then
    mkdir -p node_modules; [ -d node_modules/paqa ] && mv node_modules/paqa node_modules/.paqa-AAAAAAAA
    echo "npm error network" >&2; exit 1
  fi
  v="$(sed -n 's/.*"version": "\\(.*\\)".*/\\1/p' package-lock.json)"
  mkdir -p node_modules/paqa; echo "{\\"name\\":\\"paqa\\",\\"version\\":\\"$v\\"}" > node_modules/paqa/package.json
  cp package-lock.json node_modules/.package-lock.json
  [ "$modo" = ok-reescribe ] && echo >> package-lock.json
  exit 0
fi
if [ "$1 $2" = "run build" ]; then mkdir -p web/dist; echo web > web/dist/index.html; fi
exit 0`;

const lock = (v: string) => `{\n  "packages": {\n    "node_modules/paqa": {\n      "version": "${v}"\n    }\n  }\n}\n`;

interface Proyecto extends MacFalso {
  /** Un commit nuevo en el origen: el siguiente `go` lo trae. */
  publicar(ficheros: Record<string, string>): void;
  npm(...modos: string[]): void;
  go(vivos?: string[]): { estado: number | null; salida: string };
  /** Las instalaciones pedidas a npm desde la última vez que se miró. */
  instalaciones(): number;
  head(): string;
  version(): string;
}

function proyecto(): Proyecto {
  const dir = fs.mkdtempSync(path.join(BASE, 'p-'));
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
    });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const origen = path.join(dir, 'origen.git');
  const autor = path.join(dir, 'autor');
  const root = path.join(dir, 'Mis cosas ñ');
  fs.mkdirSync(autor);
  git(dir, 'init', '-q', '--bare', '-b', RAMA, origen);
  git(autor, 'init', '-q', '-b', RAMA);
  fs.cpSync(path.join(REPO, 'scripts'), path.join(autor, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(autor, '.gitignore'), 'node_modules\ndata/*\n.env\nweb/dist\n');
  fs.writeFileSync(path.join(autor, 'package-lock.json'), lock('1.0.0'));
  fs.writeFileSync(path.join(autor, 'mi nota.md'), 'original\n');
  const subir = (m: string) => {
    git(autor, 'add', '-A');
    git(autor, 'commit', '-q', '-m', m);
    git(autor, 'push', '-q', origen, RAMA);
  };
  subir('uno');
  git(dir, 'clone', '-q', '-b', RAMA, origen, root);

  // Lo que ya hay en el ordenador: las dependencias de «uno» (con el enlace de un workspace) y una base vieja.
  const nm = path.join(root, 'node_modules');
  fs.mkdirSync(path.join(nm, 'paqa'), { recursive: true });
  fs.mkdirSync(path.join(nm, '@tennis'));
  fs.mkdirSync(path.join(root, 'server'));
  fs.symlinkSync('../../server', path.join(nm, '@tennis', 'server'));
  fs.writeFileSync(path.join(nm, 'paqa', 'package.json'), '{"name":"paqa","version":"1.0.0"}');
  fs.writeFileSync(path.join(nm, '.package-lock.json'), lock('1.0.0'));
  fs.mkdirSync(path.join(root, 'data'));
  const db = new DatabaseSync(path.join(root, 'data', 'history.db'));
  db.exec("CREATE TABLE matches (tourney_date TEXT); INSERT INTO matches VALUES ('20260105');");
  db.close();

  const mac = macFalso(dir, root);
  mac.comando('npm', NPM);
  const modos = path.join(mac.home, 'npm-modo');
  fs.writeFileSync(modos, '');
  let vistas = 0;
  return {
    ...mac,
    publicar(ficheros) {
      for (const [f, t] of Object.entries(ficheros)) {
        fs.mkdirSync(path.dirname(path.join(autor, f)), { recursive: true });
        fs.writeFileSync(path.join(autor, f), t);
      }
      subir('dos');
    },
    npm: (...m) => fs.writeFileSync(modos, m.map((x) => `${x}\n`).join('')),
    go: (vivos = SERVICIO) => mac.correr('go.mjs', [], { vivos }),
    instalaciones() {
      const total = mac.llamadas().filter((l) => l === 'npm install').length;
      const n = total - vistas;
      vistas = total;
      return n;
    },
    head: () => git(root, 'log', '-1', '--format=%s'),
    version: () => (JSON.parse(fs.readFileSync(path.join(nm, 'paqa', 'package.json'), 'utf8')) as { version: string }).version,
  };
}

test('go: si npm install no puede, deja las dependencias que había, no reinicia el servicio y dice qué hacer', () => {
  const p = proyecto();
  p.ponerServicio();
  p.npm('ok');
  assert.equal(p.go().estado, 0);
  p.publicar({ 'package-lock.json': lock('2.0.0') });
  const antes = p.llamadas().length;

  p.npm('falla', 'falla');
  const r = p.go();
  assert.equal(r.estado, 1, r.salida);
  assert.equal(p.head(), 'dos', 'el código ya es el nuevo');
  assert.equal(p.version(), '1.0.0', 'las dependencias de antes, enteras');
  assert.equal(fs.readlinkSync(path.join(p.root, 'node_modules', '@tennis', 'server')), '../../server', 'los enlaces de los workspaces, tal cual');
  assert.deepEqual(p.llamadas().slice(antes).filter((l) => l.startsWith('launchctl')), [], 'el servicio no se toca');
  assert.match(r.salida, /en segundo plano sigue en marcha con las dependencias de antes/);
  assert.match(r.salida, /cuando haya red.*npm run go/i);
  assert.equal(fs.existsSync(path.join(p.root, 'data', '.node_modules-anterior')), false);

  // Con red otra vez, el mismo comando acaba el trabajo.
  p.npm('ok');
  const otra = p.go();
  assert.equal(otra.estado, 0, otra.salida);
  assert.equal(p.version(), '2.0.0');
});

test('go: un resto de una instalación cortada (ENOTEMPTY) se arregla solo, con una carpeta limpia', () => {
  const p = proyecto();
  p.publicar({ 'package-lock.json': lock('2.0.0') });
  p.npm('falla', 'ok');
  const r = p.go([]);
  assert.equal(r.estado, 0, r.salida);
  assert.equal(p.instalaciones(), 2);
  assert.equal(p.version(), '2.0.0');
});

test('go: devolver package-lock.json a su versión no cuenta como un cambio de dependencias', () => {
  const p = proyecto();
  p.publicar({ 'package-lock.json': lock('2.0.0') });
  p.npm('ok-reescribe', 'ok-reescribe', 'ok-reescribe');
  assert.equal(p.go([]).estado, 0);
  assert.equal(p.instalaciones(), 1);
  const r = p.go([]);
  assert.match(r.salida, /devuelto a su versión del repo: package-lock\.json/);
  assert.equal(p.instalaciones(), 0, r.salida);
  // Y uno que sí cambia, sí.
  p.publicar({ 'package-lock.json': lock('3.0.0') });
  assert.equal(p.go([]).estado, 0);
  assert.equal(p.instalaciones(), 1);
  assert.equal(p.version(), '3.0.0');
});

test('go: con el servicio no propone update-all (rehace el tenis bajo el servidor); sin él, sí', () => {
  const p = proyecto();
  p.npm('ok');
  assert.match(p.go([]).salida, /resultados hasta 2026-01-05 .*npm run update-all -- --skip-odds/);
  p.ponerServicio();
  const r = p.go();
  assert.equal(r.estado, 0, r.salida);
  assert.doesNotMatch(r.salida, /update-all/);
  assert.match(r.salida, /resultados hasta 2026-01-05 .*los baja solo cada 6 h/);
  fs.writeFileSync(path.join(p.root, '.env'), 'RESULTS_REFRESH_HOURS=12\n');
  assert.match(p.go().salida, /los baja solo cada 12 h/);
  fs.writeFileSync(path.join(p.root, '.env'), 'RESULTS_REFRESH_HOURS=0\n');
  const apagado = p.go().salida;
  assert.doesNotMatch(apagado, /los baja solo/, 'con 0 no los baja nadie: decirlo sería falso');
  assert.match(apagado, /RESULTS_REFRESH_HOURS=0/);
});

test('go: un fichero sin seguir que estorba al pull: el comando que propone funciona y no pierde nada', () => {
  const p = proyecto();
  p.npm('ok', 'ok');
  p.publicar({ 'docs/NUEVO ñ $x.md': 'del proyecto\n' });
  fs.mkdirSync(path.join(p.root, 'docs'));
  fs.writeFileSync(path.join(p.root, 'docs', 'NUEVO ñ $x.md'), 'mío\n');
  fs.writeFileSync(path.join(p.root, 'docs', 'NUEVO ñ $x.md.mio'), 'mío de otra vez\n');
  const r = p.go([]);
  assert.equal(p.head(), 'uno');
  assert.doesNotMatch(r.salida, /git checkout --|git stash/, 'git no conoce ese fichero: ninguno de los dos sirve');
  const comando = /^\s*(mv .*) && npm run go$/m.exec(r.salida)?.[1];
  assert.ok(comando, r.salida);
  const mv = spawnSync('bash', ['-c', comando], { cwd: p.root, encoding: 'utf8' });
  assert.equal(mv.status, 0, mv.stderr);
  p.go([]);
  assert.equal(p.head(), 'dos');
  const leer = (f: string) => fs.readFileSync(path.join(p.root, 'docs', f), 'utf8');
  assert.equal(leer('NUEVO ñ $x.md'), 'del proyecto\n');
  assert.equal(leer('NUEVO ñ $x.md.mio'), 'mío de otra vez\n', 'lo que ya se llamaba así no se pisa');
  assert.equal(leer('NUEVO ñ $x.md.mio-2'), 'mío\n');
});

test('go: un fichero cambiado con espacios en el nombre: el comando que propone funciona', () => {
  const p = proyecto();
  p.npm('ok', 'ok');
  p.publicar({ 'mi nota.md': 'del proyecto\n' });
  fs.writeFileSync(path.join(p.root, 'mi nota.md'), 'cambiada\n');
  const r = p.go([]);
  const comando = /(git checkout -- .*)$/m.exec(r.salida)?.[1];
  assert.ok(comando, r.salida);
  const c = spawnSync('bash', ['-c', comando], { cwd: p.root, encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  p.go([]);
  assert.equal(p.head(), 'dos');
});

test('go: ODDS_API_KEY vacía seguida de otra línea no es una clave; THE_ODDS_API_KEY sí', () => {
  const p = proyecto();
  p.npm('ok');
  fs.writeFileSync(path.join(p.root, '.env'), 'ODDS_API_KEY=\nAUTO_REFRESH_MINUTES=0\n');
  assert.match(p.go([]).salida, /sin ODDS_API_KEY/);
  fs.writeFileSync(path.join(p.root, '.env'), 'THE_ODDS_API_KEY=abcdefgh\n');
  assert.doesNotMatch(p.go([]).salida, /sin ODDS_API_KEY/);
});
