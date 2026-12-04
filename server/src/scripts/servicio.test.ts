// scripts/servicio-lib.mjs y scripts/servicio.mjs: la app en segundo plano en un Mac (4-dic). El dueño tenía
// que dejar una ventana de la Terminal abierta para usarla; ahora launchd la arranca al iniciar sesión.
// Aquí no hay launchd (ni macOS): se prueba lo que se escribe y lo que se decide, nunca se carga nada.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Todo lo temporal de estos tests, debajo de una carpeta que se borra al acabar (sin restos). */
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'servicio-tests-'));
after(() => fs.rmSync(BASE, { recursive: true, force: true }));
const lib = (await import(path.join(ROOT, 'scripts', 'servicio-lib.mjs'))) as {
  ETIQUETA: string;
  PUERTO: number;
  rutas: (home: string, root: string) => { agente: string; guion: string; log: string; estado: string };
  plistServicio: (o: { guion: string; log: string; root: string }) => string;
  guionServicio: (o: { root: string; nodo: string; puerto: number; log: string }) => string;
  necesitaConstruir: (o: { estado: { commit?: string } | null; head: string | null; hayDist: boolean }) => boolean;
  queHacer: (o: { necesitaConstruir: boolean; responde: boolean }) => 'construir' | 'arrancar' | 'abrir';
  motivoParaNoInstalar: (o: { plataforma: string; uid: number | undefined; autoInstalado?: boolean }) => string | null;
  queHacerConEnv: (o: { necesitaConstruir: boolean; responde: boolean; envCambiado: boolean }) => 'construir' | 'arrancar' | 'abrir';
  envCambiado: (o: { estado: { envMtime?: number | null } | null; envMtime: number | null }) => boolean;
  carpetaDelServicio: (plist: string) => string | null;
  construirWeb: (root: string, opts?: { construir?: () => boolean }) => boolean;
  rutaAgenteAuto: (home: string) => string;
  ultimasLineas: (fichero: string, n: number, maxBytes?: number) => string[];
  copiaEnVentana: (opts?: { fetch?: typeof fetch }) => Promise<boolean>;
};

test('el plist: arranca al iniciar sesión, se relanza si cae y escribe en su log', () => {
  const r = lib.rutas('/Users/alguien', '/Users/alguien/Sport Betting');
  assert.equal(r.agente, `/Users/alguien/Library/LaunchAgents/${lib.ETIQUETA}.plist`);
  assert.equal(r.guion, '/Users/alguien/Sport Betting/data/servicio.sh');
  const x = lib.plistServicio({ guion: r.guion, log: r.log, root: '/Users/alguien/Sport Betting' });
  assert.match(x, /<key>Label<\/key><string>local\.sports-predictor\.app<\/string>/);
  assert.match(x, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(x, /<key>KeepAlive<\/key>\s*<dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
  assert.match(x, /<key>ThrottleInterval<\/key><integer>30<\/integer>/);
  assert.match(x, /<array><string>\/bin\/bash<\/string><string>\/Users\/alguien\/Sport Betting\/data\/servicio\.sh<\/string><\/array>/);
  assert.match(x, /<key>StandardOutPath<\/key><string>\/Users\/alguien\/Sport Betting\/data\/servicio\.log<\/string>/);
  assert.doesNotMatch(x, /ODDS_API_KEY|APP_PASSWORD|TOTP/, 'ningún secreto en el plist: el servidor lee el .env él mismo');
});

test('el plist escapa lo que el XML no admite en una ruta', () => {
  const x = lib.plistServicio({ guion: '/tmp/a&b<c>/servicio.sh', log: '/tmp/a&b<c>/servicio.log', root: '/tmp/a&b<c>' });
  assert.match(x, /\/tmp\/a&amp;b&lt;c&gt;\/servicio\.sh/);
  assert.doesNotMatch(x, /a&b/);
});

test('el guion: busca Node aunque launchd no lea el .zshrc, pone npm en el PATH y arranca el servidor', () => {
  const sh = lib.guionServicio({ root: '/Users/alguien/Sport Betting', nodo: '/Users/alguien/.nvm/versions/node/v22.14.0/bin/node', puerto: 7373, log: '/Users/alguien/Sport Betting/data/servicio.log' });
  assert.match(sh, /^#!\/bin\/bash\n/);
  assert.match(sh, /cd "\/Users\/alguien\/Sport Betting\/server" \|\| exit 1/);
  assert.match(sh, /NODO="\/Users\/alguien\/\.nvm\/versions\/node\/v22\.14\.0\/bin\/node"/);
  assert.match(sh, /\$HOME\/\.nvm\/nvm\.sh/, 'si el Node de la instalación ya no está, lo busca como abrir.command');
  assert.match(sh, /export PATH="\$\(dirname "\$NODO"\):/, 'el servidor lanza npm para bajar resultados: npm vive junto a node');
  assert.match(sh, /export PORT="7373"/);
  assert.match(sh, /export NODE_OPTIONS="--experimental-sqlite --disable-warning=ExperimentalWarning"/);
  assert.match(sh, /exec "\$NODO" --import tsx src\/index\.ts\n/);
  assert.doesNotMatch(sh, /ODDS_API_KEY|APP_PASSWORD/);
});

test('el guion: el log se vacía al arrancar si pasa de 20 MB, guardando el anterior (launchd ya lo tiene abierto)', () => {
  const sh = lib.guionServicio({ root: '/r', nodo: '/n/node', puerto: 7373, log: '/r/data/servicio.log' });
  assert.match(sh, /-gt 20971520/);
  assert.match(sh, /cp -f "\$LOG" "\$LOG\.1" && : > "\$LOG"/, 'mover el fichero no sirve: launchd seguiría escribiendo en el movido');
});

test('el guion: una ruta con comillas, $ o ` no rompe el bash', () => {
  const sh = lib.guionServicio({ root: '/tmp/a"b$c`d', nodo: '/n/node', puerto: 7373, log: '/tmp/a"b$c`d/data/servicio.log' });
  assert.match(sh, /cd "\/tmp\/a\\"b\\\$c\\`d\/server"/);
  const dir = fs.mkdtempSync(path.join(BASE, 'servicio-'));
  const f = path.join(dir, 's.sh');
  fs.writeFileSync(f, sh);
  const r = spawnSync('bash', ['-n', f], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('construir: sin la web construida, sin estado o con otro commit; si no, no', () => {
  assert.equal(lib.necesitaConstruir({ estado: { commit: 'a' }, head: 'a', hayDist: true }), false);
  assert.equal(lib.necesitaConstruir({ estado: { commit: 'a' }, head: 'b', hayDist: true }), true);
  assert.equal(lib.necesitaConstruir({ estado: null, head: 'a', hayDist: true }), true);
  assert.equal(lib.necesitaConstruir({ estado: { commit: 'a' }, head: 'a', hayDist: false }), true);
  assert.equal(lib.necesitaConstruir({ estado: { commit: 'a' }, head: null, hayDist: true }), false, 'sin git no se sabe: no se reconstruye por eso');
});

test('npm run go con el servicio: construye y reinicia si cambió el código, lo arranca si no responde, si no solo abre', () => {
  assert.equal(lib.queHacer({ necesitaConstruir: true, responde: true }), 'construir');
  assert.equal(lib.queHacer({ necesitaConstruir: true, responde: false }), 'construir');
  assert.equal(lib.queHacer({ necesitaConstruir: false, responde: false }), 'arrancar');
  assert.equal(lib.queHacer({ necesitaConstruir: false, responde: true }), 'abrir');
});

test('fuera de un Mac no instala nada y lo dice', { skip: process.platform === 'darwin' }, () => {
  const home = fs.mkdtempSync(path.join(BASE, 'home-'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'servicio.mjs')], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /macOS/);
  assert.equal(fs.existsSync(path.join(home, 'Library')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'data', 'servicio.sh')), false);
});

// security-reviewer (4-dic): con DEV_LAN=on en el .env (lo que .env.example propone para el móvil), el servicio
// escuchaba en toda la red sin contraseña, siempre y sin ventana. El guion fija 127.0.0.1: manda sobre el .env.
test('el guion fija 127.0.0.1 aunque el .env diga DEV_LAN=on, y registra solo avisos y errores', () => {
  const sh = lib.guionServicio({ root: '/r', nodo: '/n/node', puerto: 7373, log: '/r/data/servicio.log' });
  assert.match(sh, /export HOST="127\.0\.0\.1"/);
  assert.match(sh, /export LOG_LEVEL="warn"/, 'cada petición en info llenaba el log entre reinicios');
});

test('no se instala como root ni fuera de un Mac', () => {
  assert.match(lib.motivoParaNoInstalar({ plataforma: 'darwin', uid: 0 })!, /sudo/);
  assert.match(lib.motivoParaNoInstalar({ plataforma: 'linux', uid: 501 })!, /macOS/);
  assert.equal(lib.motivoParaNoInstalar({ plataforma: 'darwin', uid: 501 }), null);
});

test('las últimas líneas del log se leen del final, sin cargar el fichero entero', () => {
  const dir = fs.mkdtempSync(path.join(BASE, 'log-'));
  const f = path.join(dir, 'servicio.log');
  fs.writeFileSync(f, 'x'.repeat(5_000_000) + '\nuna\ndos\ntres\n');
  assert.deepEqual(lib.ultimasLineas(f, 2, 64 * 1024), ['dos', 'tres']);
  assert.deepEqual(lib.ultimasLineas(path.join(dir, 'no-existe.log'), 3), []);
});

// security-reviewer (4-dic): el servicio nunca usa el 7374; si ahí contesta esta app, es `npm run dev` en una
// ventana, y reiniciar el servicio pondría a launchd a relanzarlo cada 30 s contra la misma base.
test('una copia en una ventana se reconoce por el puerto de la API, que el servicio no usa', async () => {
  const falso = (respondeEn: number | null) => (async (url: string) => {
    const u = new URL(url);
    if (Number(u.port) !== respondeEn) throw new Error('nadie');
    return { status: 200, text: async () => (u.pathname === '/ready' ? JSON.stringify({ migraciones: 'ok', trabajos: 'ok' }) : '') };
  }) as unknown as typeof fetch;
  assert.equal(await lib.copiaEnVentana({ fetch: falso(7374) }), true);
  assert.equal(await lib.copiaEnVentana({ fetch: falso(7373) }), false);
  assert.equal(await lib.copiaEnVentana({ fetch: falso(null) }), false);
});

// data-guardian (4-dic): `npm run auto` con el servicio no puede reemplazar la base (está abierta) y caía
// cada día a reconstruir el tenis bajo el servidor en marcha. No pueden estar los dos puestos.
test('no se instala con la actualización diaria (npm run auto) puesta', () => {
  assert.match(lib.motivoParaNoInstalar({ plataforma: 'darwin', uid: 501, autoInstalado: true })!, /npm run auto -- --quitar/);
  assert.equal(lib.rutaAgenteAuto('/Users/alguien'), '/Users/alguien/Library/LaunchAgents/local.sports-predictor.datos.plist');
});

// data-guardian (4-dic): la clave se lee al arrancar. Con el servicio, poner la clave con `npm run clave` y
// abrir con `npm run go` no la reiniciaba: semanas sin cuotas reales ni cierres.
test('npm run go reinicia el servicio si el .env cambió desde que arrancó', () => {
  assert.equal(lib.envCambiado({ estado: { envMtime: 100 }, envMtime: 100 }), false);
  assert.equal(lib.envCambiado({ estado: { envMtime: 100 }, envMtime: 200 }), true);
  assert.equal(lib.envCambiado({ estado: { envMtime: null }, envMtime: 200 }), true, 'el .env apareció');
  assert.equal(lib.envCambiado({ estado: { envMtime: 100 }, envMtime: null }), true, 'el .env desapareció');
  assert.equal(lib.envCambiado({ estado: null, envMtime: 100 }), true);
  assert.equal(lib.queHacerConEnv({ necesitaConstruir: false, responde: true, envCambiado: true }), 'arrancar');
  assert.equal(lib.queHacerConEnv({ necesitaConstruir: false, responde: true, envCambiado: false }), 'abrir');
  assert.equal(lib.queHacerConEnv({ necesitaConstruir: true, responde: true, envCambiado: true }), 'construir');
});

// data-guardian (4-dic): una etiqueta para todas las carpetas. Instalarlo desde una copia vieja dejaba de
// alimentar el libro mayor de verdad sin decir nada.
test('de qué carpeta es el servicio instalado', () => {
  const x = lib.plistServicio({ guion: '/a&b/data/servicio.sh', log: '/a&b/data/servicio.log', root: '/a&b' });
  assert.equal(lib.carpetaDelServicio(x), '/a&b');
  assert.equal(lib.carpetaDelServicio('<plist></plist>'), null);
});

// data-guardian (4-dic): Vite vacía web/dist al empezar a construir; si fallaba, la app quedaba sin web.
test('si la web no se construye, se devuelve la que había', () => {
  const root = fs.mkdtempSync(path.join(BASE, 'web-'));
  const dist = path.join(root, 'web', 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), 'la de antes');
  const falla = () => {
    fs.rmSync(dist, { recursive: true, force: true });
    fs.mkdirSync(dist);
    return false;
  };
  assert.equal(lib.construirWeb(root, { construir: falla }), false);
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'la de antes');
  const bien = () => {
    fs.writeFileSync(path.join(dist, 'index.html'), 'la nueva');
    return true;
  };
  assert.equal(lib.construirWeb(root, { construir: bien }), true);
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'la nueva');
  assert.equal(fs.existsSync(path.join(root, 'data', '.web-anterior')), false, 'la copia se borra');
});
