// La app en segundo plano en un Mac: lo que escriben y deciden `npm run servicio` y `npm run go`.
//
// ===========================================================================
// POR QUÉ
// ===========================================================================
// Para usar la app había que dejar una ventana de la Terminal abierta (`npm run go`), y al
// cerrarla la app se paraba. Con esto, launchd la arranca al iniciar sesión y la vuelve a
// levantar si se cae; se abre en el navegador en la dirección de siempre.
//
// ===========================================================================
// LO QUE HACE Y LO QUE NO
// ===========================================================================
//   · Un solo proceso: el servidor sirve la API y la web construida (web/dist) en el 7373,
//     la dirección de siempre. Mismo origen, así que el navegador conserva lo guardado
//     (idioma, selección, seguidos).
//   · Solo en este ordenador (127.0.0.1), SIEMPRE: el guion fija HOST y manda sobre el .env.
//     Con DEV_LAN=on (lo que .env.example propone para el móvil) el servicio escuchaba en toda
//     la red sin contraseña, a cada inicio de sesión y sin ventana (security-reviewer, 4-dic).
//   · Solo avisos y errores en el log (LOG_LEVEL=warn): en info, cada petición se apunta, y el
//     log solo se recorta al arrancar.
//   · Ningún secreto en el plist ni en el guion: el servidor lee el .env él mismo.
//   · Las cuotas se refrescan solas al ritmo del plan, como con la app abierta.
//   · Actualizar sigue siendo `npm run go`: trae los cambios y, con el servicio puesto,
//     reconstruye la web y lo reinicia en vez de abrir otra copia.
//
// Aquí solo hay funciones puras (probadas en server/src/scripts/servicio.test.ts) y las
// llamadas a launchctl, que solo existen en macOS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_API, DEFAULT_WEB } from './ports.mjs';
import { pareceEstaApp } from './otra-copia.mjs';

export const ETIQUETA = 'local.sports-predictor.app';
/** La dirección de siempre: la que `npm run dev` da a la web. */
export const PUERTO = DEFAULT_WEB;
/** A partir de aquí, el log se vacía al arrancar (guardando el anterior en .1). */
export const LOG_MAX_BYTES = 20 * 1024 * 1024;

/** Dónde vive cada cosa. `data/` no se sube nunca (.gitignore). */
export function rutas(home, root) {
  return {
    agente: path.join(home, 'Library', 'LaunchAgents', `${ETIQUETA}.plist`),
    guion: path.join(root, 'data', 'servicio.sh'),
    log: path.join(root, 'data', 'servicio.log'),
    estado: path.join(root, 'data', '.servicio.json'),
  };
}

/** ¿Está puesta la app en segundo plano (npm run servicio)? Solo existe en macOS. */
export const enServicio = (root) => process.platform === 'darwin' && fs.existsSync(rutas(os.homedir(), root).agente);

/** El comando que reinicia la app para que lea el .env: con el servicio, `npm run dev` se niega (24-dic). */
export const comandoReiniciar = (root) => (enServicio(root) ? 'npm run go' : 'npm run dev');

/**
 * ¿Hay ahora mismo un servidor en segundo plano sobre ESTA carpeta? El de otra copia del proyecto no
 * cuenta. Parado, la conexión se rechaza al momento; la espera larga es para uno ocupado, que tarda en
 * contestar y sigue ahí.
 */
export async function servicioEnMarcha(root) {
  if (!enServicio(root)) return false;
  const suya = carpetaDelServicio(fs.readFileSync(rutas(os.homedir(), root).agente, 'utf8'));
  if (suya && path.resolve(suya) !== path.resolve(root)) return false;
  return pareceEstaApp(PUERTO, { timeoutMs: 10_000 });
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Para meter un texto entre comillas dobles de bash sin que se interprete nada. */
const bash = (s) => String(s).replace(/[\\"$`]/g, (c) => `\\${c}`);

/**
 * El plist de launchd. Arranca al cargar (al iniciar sesión), se relanza si el proceso cae con
 * error y no en bucle (30 s entre intentos), y escribe en data/servicio.log.
 */
export function plistServicio({ guion, log, root }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${ETIQUETA}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>${xml(guion)}</string></array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <!-- Al iniciar sesión, y al cargarlo con npm run servicio. -->
  <key>RunAtLoad</key><true/>
  <!-- Si cae con error, se vuelve a levantar; si se para a propósito, no. -->
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

/**
 * El guion que lanza launchd. Va aparte del plist por lo mismo que el de `npm run auto`:
 * launchd arranca con un PATH mínimo, sin nvm ni Homebrew. Usa el Node con el que se instaló
 * y, si ya no está (otra versión de nvm), lo busca como abrir.command.
 */
export function guionServicio({ root, nodo, puerto, log }) {
  return `#!/bin/bash
# Generado por \`npm run servicio\`. Lo lanza launchd al iniciar sesión; \`npm run servicio -- --quitar\` lo borra.
set -u
cd "${bash(path.join(root, 'server'))}" || exit 1

# launchd ya tiene el log abierto: moverlo no serviría (seguiría escribiendo en el movido).
# Se copia y se vacía en su sitio.
LOG="${bash(log)}"
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt ${LOG_MAX_BYTES} ]; then
  cp -f "$LOG" "$LOG.1" && : > "$LOG"
fi

NODO="${bash(nodo)}"
if [ ! -x "$NODO" ]; then
  NODO=""
  [ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
  NODO="$(command -v node 2>/dev/null || true)"
  if [ -z "$NODO" ]; then
    for d in /opt/homebrew/bin /usr/local/bin "$HOME/.volta/bin" "$HOME/.local/bin"; do
      [ -x "$d/node" ] && NODO="$d/node" && break
    done
  fi
fi
if [ -z "$NODO" ]; then
  echo "[$(date)] no encuentro Node: la app no arranca. Vuelve a correr: npm run servicio" >&2
  exit 1
fi

# El servidor lanza npm para bajar los resultados: npm vive junto a node.
export PATH="$(dirname "$NODO"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export PORT="${puerto}"
# Solo en este ordenador, diga lo que diga el .env (DEV_LAN=on lo abriría a la red sin contraseña).
export HOST="127.0.0.1"
# Solo avisos y errores: en info se apunta cada petición, y entre reinicios el log no se recorta.
export LOG_LEVEL="warn"
export NODE_OPTIONS="--experimental-sqlite --disable-warning=ExperimentalWarning"
echo "[$(date)] arrancando en http://localhost:${puerto} · node: $NODO · npm: $(command -v npm || echo 'NO ENCONTRADO: los resultados no se bajarán')"
exec "$NODO" --import tsx src/index.ts
`;
}

/** El plist de la actualización diaria de `npm run auto`. */
export const rutaAgenteAuto = (home) => path.join(home, 'Library', 'LaunchAgents', 'local.sports-predictor.datos.plist');

/**
 * Por qué no se instala, o null.
 *   · Como root, launchd la pondría en el dominio del sistema y correría como root.
 *   · Con `npm run auto` puesto: su descarga diaria no puede reemplazar la base abierta y caía cada día
 *     a reconstruir el tenis bajo el servidor en marcha, que podía registrar para siempre una predicción
 *     hecha con los ratings a medio rehacer (data-guardian, 4-dic).
 */
export function motivoParaNoInstalar({ plataforma, uid, autoInstalado = false }) {
  if (plataforma !== 'darwin') return `Esto instala un servicio de launchd, que es de macOS (estás en ${plataforma}).`;
  if (uid === 0) return 'No lo corras con sudo: el servicio es tuyo, no del sistema. Sin sudo: npm run servicio';
  if (autoInstalado) {
    return (
      'Tienes puesta la actualización diaria (npm run auto), y no puede convivir con la app siempre en marcha:\n' +
      'no puede reemplazar la base mientras está abierta. Con el servicio, el servidor baja los resultados de\n' +
      'los deportes de equipo cada 6 h. Quítala antes: npm run auto -- --quitar'
    );
  }
  return null;
}

/** La carpeta a la que pertenece un plist del servicio (su WorkingDirectory), o null. */
export function carpetaDelServicio(plist) {
  const m = /<key>WorkingDirectory<\/key>\s*<string>([^<]*)<\/string>/.exec(plist);
  if (!m) return null;
  return m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** ¿Cambió el .env desde el último arranque del servicio? Sin estado, sí (no se sabe). */
export function envCambiado({ estado, envMtime }) {
  if (!estado) return true;
  return (estado.envMtime ?? null) !== envMtime;
}

/** La hora de modificación del .env, o null si no hay. */
export function envMtimeDe(root) {
  try {
    return fs.statSync(path.join(root, '.env')).mtimeMs;
  } catch {
    return null;
  }
}

/** Las últimas `n` líneas del log, leyendo solo su final (el log puede ser grande). */
export function ultimasLineas(fichero, n, maxBytes = 64 * 1024) {
  let fd;
  try {
    fd = fs.openSync(fichero, 'r');
  } catch {
    return [];
  }
  try {
    const tam = fs.fstatSync(fd).size;
    const desde = Math.max(0, tam - maxBytes);
    const buf = Buffer.alloc(tam - desde);
    fs.readSync(fd, buf, 0, buf.length, desde);
    const lineas = buf.toString('utf8').split('\n').filter((l) => l.length > 0);
    if (desde > 0) lineas.shift(); // la primera puede estar cortada
    return lineas.slice(-n);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * ¿Hay una copia de la app abierta en una ventana (`npm run dev`)? El servicio nunca usa el puerto
 * de la API (7374): si ahí contesta esta app, es otra copia. Con ella en marcha, (re)arrancar el
 * servicio dejaría a launchd relanzándolo cada 30 s contra la misma base (security-reviewer, 4-dic).
 */
export function copiaEnVentana(opts = {}) {
  return pareceEstaApp(DEFAULT_API, opts);
}

/** ¿Hay que construir la web antes de (re)arrancar? Sin git no se sabe: no se reconstruye por eso. */
export function necesitaConstruir({ estado, head, hayDist }) {
  if (!hayDist || !estado) return true;
  if (!head) return false;
  return estado.commit !== head;
}

/** Lo que hace `npm run go` con el servicio puesto. */
export function queHacer({ necesitaConstruir: construir, responde }) {
  if (construir) return 'construir';
  return responde ? 'abrir' : 'arrancar';
}

/** Igual, y además se reinicia si cambió el .env: la clave y lo demás solo se leen al arrancar. */
export function queHacerConEnv({ necesitaConstruir: construir, responde, envCambiado: env }) {
  const q = queHacer({ necesitaConstruir: construir, responde });
  return q === 'abrir' && env ? 'arrancar' : q;
}

// ---------------------------------------------------------------------------
// Lo que toca el sistema (solo macOS)
// ---------------------------------------------------------------------------

export function leerEstado(fichero) {
  try {
    return JSON.parse(fs.readFileSync(fichero, 'utf8'));
  } catch {
    return null;
  }
}

export function headDe(root) {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

export const hayWebConstruida = (root) => fs.existsSync(path.join(root, 'web', 'dist', 'index.html'));

/**
 * Construye la web (solo el workspace web: es lo que sirve el servidor). Devuelve si fue bien. Vite vacía
 * web/dist al empezar: si la construcción falla, se devuelve la que había, guardada en data/ (que git
 * ignora), y la app sigue abriendo (data-guardian, 4-dic).
 */
export function construirWeb(root, { construir } = {}) {
  const dist = path.join(root, 'web', 'dist');
  const anterior = path.join(root, 'data', '.web-anterior');
  fs.rmSync(anterior, { recursive: true, force: true });
  if (fs.existsSync(dist)) {
    fs.mkdirSync(path.dirname(anterior), { recursive: true });
    fs.cpSync(dist, anterior, { recursive: true });
  }
  const bien = construir
    ? construir()
    : spawnSync('npm', ['run', 'build', '--workspace', 'web'], { cwd: root, stdio: 'inherit', shell: false }).status === 0;
  if (!bien && fs.existsSync(anterior)) {
    fs.rmSync(dist, { recursive: true, force: true });
    fs.renameSync(anterior, dist);
  }
  fs.rmSync(anterior, { recursive: true, force: true });
  return bien;
}

/** Lo que había al (re)arrancar: el commit construido y el .env leído. */
export function apuntarEstado(fichero, root) {
  fs.writeFileSync(fichero, JSON.stringify({ commit: headDe(root), envMtime: envMtimeDe(root), construida: new Date().toISOString() }, null, 2));
}

const cargado = () => spawnSync('launchctl', ['list', ETIQUETA], { stdio: 'ignore' }).status === 0;
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Para el servicio y ESPERA a que su proceso haya salido (hasta 20 s: el apagado ordenado tarda hasta
 * 10). `unload` vuelve antes de que salga, y cargarlo o restaurar en ese hueco fallaba (data-guardian,
 * 4-dic). Devuelve si quedó parado.
 */
export function parar(agente) {
  spawnSync('launchctl', ['unload', agente], { stdio: 'ignore' });
  const fin = Date.now() + 20_000;
  while (cargado()) {
    if (Date.now() > fin) return false;
    dormir(250);
  }
  return true;
}

/**
 * (Re)arranca: parar del todo y volver a cargar. Con RunAtLoad, cargarlo es arrancarlo. Devuelve el
 * error, o null.
 */
export function recargar(agente) {
  if (!parar(agente)) return 'el servicio no se ha parado en 20 s; prueba otra vez en un momento';
  const r = spawnSync('launchctl', ['load', '-w', agente], { encoding: 'utf8' });
  return r.status === 0 ? null : (r.stderr || r.stdout || `launchctl salió con ${r.status}`).trim();
}

/** Espera a que esta app conteste en el puerto. */
export async function esperarLista(puerto, { timeoutMs = 90_000, cadaMs = 1_000, fetch } = {}) {
  const fin = Date.now() + timeoutMs;
  while (Date.now() < fin) {
    if (await pareceEstaApp(puerto, { fetch })) return true;
    await new Promise((ok) => setTimeout(ok, cadaMs));
  }
  return false;
}

/** Abre la dirección en el navegador por defecto (macOS). */
export function abrirNavegador(puerto) {
  spawnSync('open', [`http://localhost:${puerto}`], { stdio: 'ignore' });
}
