// Lo que decide `npm run go`, aparte para poder probarlo: go.mjs corre entero al importarlo.
//
// Tres cosas (24-dic): leer el .env línea a línea, cuidar node_modules mientras npm trabaja, y
// convertir un pull que git rechaza en un comando que funcione. Las pruebas, en
// server/src/scripts/goLib.test.ts (las funciones) y go.test.ts (el guion entero).
//
// Sin `node:sqlite` ni dependencias: go.mjs tiene que poder cargar esto con un Node viejo y con
// node_modules a medias, que son justo los casos en los que hace falta.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ===========================================================================
// EL .env
// ===========================================================================

/**
 * El valor de `nombre` en el texto de un .env, como lo leería la app (dotenv): '' si la línea está
 * vacía, null si no hay línea. Línea a línea: con una sola expresión para todo el fichero, el `\s*`
 * de detrás del «=» se tragaba el salto y `ODDS_API_KEY=` contaba como puesta (24-dic).
 */
export function valorDelEnv(texto, nombre) {
  let valor = null;
  for (const linea of texto.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([\w.-]+)\s*=(.*)$/.exec(linea);
    if (!m || m[1] !== nombre) continue;
    const entreComillas = /^\s*(["'`])(.*?)\1/.exec(m[2]);
    valor = entreComillas ? entreComillas[2] : m[2].replace(/#.*$/, '').trim();
  }
  return valor;
}

/** ¿Hay clave de cuotas? Con cualquiera de los dos nombres que acepta la app (server/src/config.ts). */
export const tieneClaveCuotas = (texto) => ['ODDS_API_KEY', 'THE_ODDS_API_KEY'].some((n) => !!valorDelEnv(texto, n)?.trim());

/** Cada cuántas horas baja el servidor los resultados; 0, apagado. Igual que server/src/scheduler/horas.ts. */
export function horasDeResultados(texto) {
  const v = valorDelEnv(texto, 'RESULTS_REFRESH_HOURS')?.trim();
  const n = Number(v);
  return !v || !Number.isFinite(n) || n < 0 ? 6 : Math.min(n, 7 * 24);
}

// ===========================================================================
// LAS DEPENDENCIAS
// ===========================================================================
// npm aparta los paquetes viejos ANTES de bajar los nuevos. Si se corta a medias (sin red, la ventana
// cerrada), node_modules queda sin fastify ni esbuild: la app en segundo plano sigue viva en memoria,
// pero no arranca en el siguiente inicio de sesión, y repetir npm install falla con ENOTEMPTY por los
// restos (24-dic). Así que se guarda una copia, como hace construirWeb con web/dist.

const rutasDeps = (root) => ({
  modulos: path.join(root, 'node_modules'),
  /** Lo que npm dice haber instalado. Solo lo escribe al terminar bien. */
  instalado: path.join(root, 'node_modules', '.package-lock.json'),
  /** Con qué package-lock.json se instaló. npm no toca los ficheros con punto. */
  marca: path.join(root, 'node_modules', '.go-lock'),
  lock: path.join(root, 'package-lock.json'),
  copia: path.join(root, 'data', '.node_modules-anterior'),
  /** La copia mientras se hace: con el otro nombre solo existe entera. */
  copiando: path.join(root, 'data', '.node_modules-anterior.tmp'),
});

/** maxRetries: en un Mac, Spotlight o el Finder pueden escribir en la carpeta mientras se borra. */
const borrar = (ruta) => fs.rmSync(ruta, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });

/** Copia node_modules, con los enlaces de los workspaces y de .bin tal cual. */
function copiar(desde, hasta) {
  fs.cpSync(desde, hasta, {
    recursive: true,
    verbatimSymlinks: true,
    // En APFS es un clon: casi instantáneo y sin ocupar el doble. Donde no se puede, copia normal.
    mode: fs.constants.COPYFILE_FICLONE,
    // No sobra: sin filtro, Node 22 copia por un camino en C++ que no mira `mode`, y no clona.
    filter: () => true,
  });
}

function ponerCopia({ copia, modulos }) {
  borrar(modulos);
  try {
    fs.renameSync(copia, modulos);
  } catch (e) {
    // data/ en otro disco (un enlace): no se puede mover, se copia.
    if (e.code !== 'EXDEV') throw e;
    copiar(copia, modulos);
    borrar(copia);
  }
}

const fechaDe = (ruta) => fs.statSync(ruta, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** El SHA-256 de package-lock.json, o null si no hay. */
function huellaDelLock(root) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(rutasDeps(root).lock)).digest('hex');
  } catch {
    return null;
  }
}

/** ¿Está en el disco todo lo que npm dijo haber instalado, y con su versión? */
export function dependenciasEnteras(root) {
  try {
    const { packages } = JSON.parse(fs.readFileSync(rutasDeps(root).instalado, 'utf8'));
    return Object.entries(packages).every(([ruta, p]) => {
      // Los workspaces (enlaces) no se instalan, y uno opcional puede faltar en este sistema.
      if (!ruta.includes('node_modules/') || p.link || p.optional) return true;
      return JSON.parse(fs.readFileSync(path.join(root, ruta, 'package.json'), 'utf8')).version === p.version;
    });
  } catch {
    return false;
  }
}

/**
 * Antes de mirar nada: si la última instalación se cortó (la ventana cerrada a medias), devuelve las
 * dependencias que había; si terminó, borra la copia que sobra. Devuelve si las ha devuelto.
 */
export function repararDependencias(root) {
  const r = rutasDeps(root);
  borrar(r.copiando);
  if (!fs.existsSync(r.copia)) return false;
  // npm escribe `instalado` lo último. Si es más viejo que la copia, npm no llegó al final.
  const termino = fechaDe(r.instalado) > fechaDe(r.copia);
  if (termino && dependenciasEnteras(root)) {
    borrar(r.copia);
    return false;
  }
  ponerCopia(r);
  return true;
}

/**
 * Por qué hay que instalar, o null si no hace falta. Por el CONTENIDO del lock y no por su fecha: el
 * paso 3 lo devuelve a su versión del repo, y eso lo dejaba «más nuevo» en cada arranque (24-dic).
 * @returns {'primera' | 'incompletas' | 'sin-marca' | 'lock' | null}
 */
export function motivoInstalar(root) {
  const r = rutasDeps(root);
  if (!fs.existsSync(r.modulos)) return 'primera';
  if (!dependenciasEnteras(root)) return 'incompletas';
  if (!fs.existsSync(r.marca)) return 'sin-marca';
  return fs.readFileSync(r.marca, 'utf8').split('\n').includes(huellaDelLock(root)) ? null : 'lock';
}

/**
 * Instala sin poder perder lo que había. `instalar` corre npm y devuelve si fue bien. Si falla, otra
 * vez desde una carpeta limpia (así se arregla el ENOTEMPTY); si vuelve a fallar, devuelve la copia.
 *   instaladas   todo bien
 *   anteriores   no se ha podido; node_modules es el de antes
 *   sin-copia    no se pudo guardar la copia (disco lleno…): no se ha tocado nada
 *   fallo        no se ha podido, y lo de antes (devuelto también, si había algo) no estaba entero
 * @returns {{ estado: 'instaladas' | 'anteriores' | 'sin-copia' | 'fallo', error?: string }}
 */
export function instalarDependencias(root, { instalar, avisar = () => {} }) {
  const r = rutasDeps(root);
  // La de antes y la de después: npm puede reescribir el lock, y el siguiente `go` lo devuelve al del
  // repo. Las dos describen lo que se acaba de instalar.
  const huellas = [huellaDelLock(root)];
  // Se guarda lo que haya, entero o no: volver a lo de antes nunca es peor que quedarse a medias.
  const habia = fs.existsSync(r.modulos);
  const enteras = dependenciasEnteras(root);
  if (habia) {
    try {
      borrar(r.copiando);
      copiar(r.modulos, r.copiando);
      borrar(r.copia);
      fs.renameSync(r.copiando, r.copia);
    } catch (e) {
      try {
        borrar(r.copiando);
      } catch {
        // Lo que importa es el primer error; el resto lo limpia repararDependencias la próxima vez.
      }
      return { estado: 'sin-copia', error: e.message };
    }
  }
  let bien = instalar();
  if (!bien) {
    avisar('npm install ha fallado; pruebo otra vez desde una carpeta limpia…');
    borrar(r.modulos);
    bien = instalar();
  }
  if (bien) {
    huellas.push(huellaDelLock(root));
    fs.writeFileSync(r.marca, `${huellas.join('\n')}\n`);
    borrar(r.copia);
    return { estado: 'instaladas' };
  }
  if (habia) ponerCopia(r);
  return { estado: enteras ? 'anteriores' : 'fallo' };
}

// ===========================================================================
// UN PULL QUE GIT RECHAZA
// ===========================================================================

/** Entre comillas simples, para pegarlo en la Terminal: espacios, $ y ! no significan nada ahí. */
const entreComillas = (f) => `'${f.replace(/'/g, "'\\''")}'`;

/** Los ficheros que git lista, uno por línea y con tabulador, bajo la frase `titular`. */
function ficherosBajo(err, titular) {
  const m = new RegExp(`${titular.source}.*\\n((?:\\t.+\\n?)*)`, 'i').exec(err);
  return m ? m[1].split('\n').map((l) => l.slice(1)).filter(Boolean) : null;
}

/** Un nombre que no exista para apartar `f`: `mv` pisaría uno que ya esté. */
function nombreLibre(root, f) {
  for (let n = 1; ; n++) {
    const libre = n === 1 ? `${f}.mio` : `${f}.mio-${n}`;
    if (!fs.existsSync(path.join(root, libre))) return libre;
  }
}

/**
 * Lo que hay que decir cuando el pull choca con ficheros de esta carpeta, o null si falló por otra
 * cosa. Son dos casos con remedios distintos, y git dice «would be overwritten by merge» en los dos:
 * a un fichero SIN SEGUIR, `git checkout --` no lo conoce y `git stash` no lo guarda, así que con ese
 * consejo la app se quedaba en la versión vieja para siempre (24-dic).
 * @returns {{ texto: string, arreglo: string } | null}
 */
export function avisoDePull(err, root) {
  const sinSeguir = ficherosBajo(err, /untracked working tree files would be overwritten by (?:merge|checkout)/);
  if (sinSeguir?.length) {
    const mover = sinSeguir.map((f) => `mv -- ${entreComillas(f)} ${entreComillas(nombreLibre(root, f))}`);
    return {
      texto: `el proyecto trae ahora un fichero que tú ya tenías por tu cuenta (${sinSeguir.join(', ')}), y el pull no puede pisarlo`,
      arreglo: `Aparta el tuyo y vuelve a correrlo, con esta línea:\n        ${[...mover, 'npm run go'].join(' && ')}`,
    };
  }
  if (!/would be overwritten by (merge|checkout)|Please commit your changes/i.test(err)) return null;
  const cambiados = ficherosBajo(err, /changes to the following files would be overwritten by (?:merge|checkout)/) ?? [];
  return {
    texto: `tienes cambios locales en ${cambiados.length ? cambiados.join(', ') : 'algún fichero'} y el pull no puede pisarlos`,
    arreglo: cambiados.length
      ? `Si no son tuyos a propósito: git checkout -- ${cambiados.map(entreComillas).join(' ')}\n        Si sí lo son: guárdalos con git stash y vuelve a correrlo.`
      : 'Guárdalos con git stash, o descártalos con git checkout -- <fichero>.',
  };
}
