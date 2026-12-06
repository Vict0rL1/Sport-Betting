// `npm run servicio` — la app en segundo plano en un Mac, sin ventana de la Terminal.
//
//   npm run servicio                 la instala: arranca sola al iniciar sesión, en http://localhost:7373
//   npm run servicio -- --estado     ¿está puesta?, ¿contesta?, últimas líneas del log
//   npm run servicio -- --reiniciar  reconstruye la web y la reinicia
//   npm run servicio -- --parar      la para hasta el próximo inicio de sesión (p. ej. antes de npm run restore)
//   npm run servicio -- --quitar     la quita: vuelve a ser `npm run go` en una ventana
//
// Para actualizar, `npm run go` (o doble clic en abrir.command) como siempre: trae los cambios
// y, con el servicio puesto, reconstruye la web y lo reinicia en vez de abrir otra copia.
// El porqué de cada decisión está en scripts/servicio-lib.mjs.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  ETIQUETA, PUERTO, rutas, plistServicio, guionServicio, construirWeb, apuntarEstado, recargar, parar,
  esperarLista, abrirNavegador, motivoParaNoInstalar, ultimasLineas as ultimas, copiaEnVentana,
  carpetaDelServicio, rutaAgenteAuto,
} from './servicio-lib.mjs';
import { pareceEstaApp } from './otra-copia.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = { bold: '\x1b[1m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', amber: '\x1b[33m', off: '\x1b[0m' };
const args = process.argv.slice(2);
const R = rutas(os.homedir(), ROOT);
const URL_APP = `http://localhost:${PUERTO}`;

console.log(`\n${C.bold}La app en segundo plano${C.off}`);

if (process.platform !== 'darwin') {
  // Ni se intenta: un plist de launchd fuera de macOS no hace nada, y decir «instalado» sería mentir.
  console.log(
    `\n${C.amber}Esto instala un servicio de launchd, que es de macOS.${C.off} Estás en ${process.platform}.\n` +
      `Aquí la app se arranca con ${C.bold}npm run go${C.off} y se usa mientras esa ventana esté abierta.\n`,
  );
  process.exit(0);
}

const ok = (m) => console.log(`  ${C.green}✓${C.off} ${m}`);
const mal = (m, como = '') => {
  console.error(`\n  ${C.red}✗ ${m}${C.off}${como ? `\n\n    ${como.split('\n').join('\n    ')}` : ''}\n`);
  process.exit(1);
};
const ultimasLineas = (n) => ultimas(R.log, n);
const instalado = () => fs.existsSync(R.agente);

// Como root, launchd la pondría en el dominio del sistema y correría como root (security-reviewer, 4-dic).
{
  const motivo = motivoParaNoInstalar({ plataforma: process.platform, uid: process.getuid?.() });
  if (motivo) mal(motivo);
}
/** La carpeta a la que pertenece el servicio instalado (una etiqueta para todas las copias del proyecto). */
const carpeta = () => (instalado() ? carpetaDelServicio(fs.readFileSync(R.agente, 'utf8')) : null);
/**
 * Instalarlo o reiniciarlo desde otra copia del proyecto dejaba de alimentar el libro mayor de verdad,
 * sin decir nada (data-guardian, 4-dic).
 */
function deEstaCarpeta() {
  const c = carpeta();
  if (c && path.resolve(c) !== path.resolve(ROOT)) {
    mal(`La app en segundo plano es de otra carpeta: ${c}`, 'Para moverla aquí, quítala (npm run servicio -- --quitar) y vuelve a correr: npm run servicio');
  }
}
/** Una copia en una ventana (npm run dev) y el servicio sobre la misma base, no. */
async function sinCopiaEnVentana() {
  if (await copiaEnVentana()) mal('La app está abierta en una ventana (npm run dev o npm run go).', 'Ciérrala con Ctrl+C en esa ventana y vuelve a correr esto.');
}

/** ¿Hay algo escuchando en el puerto? */
const ocupado = (puerto) =>
  new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(true));
    s.once('listening', () => s.close(() => res(false)));
    s.listen(puerto, '127.0.0.1');
  });

async function esperarYAbrir() {
  console.log(`  ${C.dim}esperando a que conteste (la primera vez tarda un poco más)…${C.off}`);
  if (await esperarLista(PUERTO)) {
    ok(`en marcha: ${C.bold}${URL_APP}${C.off}`);
    abrirNavegador(PUERTO);
    return true;
  }
  console.error(`\n  ${C.red}✗ No contesta en ${URL_APP}.${C.off} Lo último del log (${R.log}):\n`);
  for (const l of ultimasLineas(12)) console.error(`    ${C.dim}${l.slice(0, 160)}${C.off}`);
  console.error(`\n    Más: npm run servicio -- --estado\n`);
  return false;
}

// ---------------------------------------------------------------------------
if (args.includes('--estado') || args.includes('--status')) {
  if (!instalado()) {
    console.log(`  ${C.dim}No está instalada: la app se arranca con npm run go.${C.off}\n`);
    process.exit(0);
  }
  ok(`instalada (${R.agente})`);
  console.log(`  ${C.dim}  sirve la carpeta ${carpeta() ?? '(desconocida)'}${C.off}`);
  const l = spawnSync('launchctl', ['list', ETIQUETA], { encoding: 'utf8' });
  if (l.status !== 0) console.log(`  ${C.amber}·${C.off} parada (vuelve sola al iniciar sesión; ahora: npm run go)`);
  else {
    const pid = /"PID" = (\d+);/.exec(l.stdout)?.[1];
    const salida = /"LastExitStatus" = (\d+);/.exec(l.stdout)?.[1];
    console.log(pid ? `  ${C.green}✓${C.off} cargada, proceso ${pid}` : `  ${C.amber}·${C.off} cargada pero sin proceso${salida && salida !== '0' ? ` (la última vez salió con ${salida})` : ''}`);
  }
  console.log((await pareceEstaApp(PUERTO)) ? `  ${C.green}✓${C.off} contesta en ${URL_APP}` : `  ${C.amber}·${C.off} no contesta en ${URL_APP}`);
  const lineas = ultimasLineas(8);
  if (lineas.length) {
    console.log(`\n  ${C.dim}Últimas líneas de ${R.log}:${C.off}`);
    for (const x of lineas) console.log(`    ${C.dim}${x.slice(0, 160)}${C.off}`);
  }
  console.log('');
  process.exit(0);
}

if (args.includes('--quitar') || args.includes('--remove')) {
  const de = carpeta();
  if (instalado() && !parar(R.agente)) mal('No se ha parado en 20 s; prueba otra vez en un momento.');
  if (de && path.resolve(de) !== path.resolve(ROOT)) console.log(`  ${C.dim}era la de ${de}${C.off}`);
  for (const f of [R.agente, R.guion, R.estado]) if (fs.existsSync(f)) fs.unlinkSync(f);
  ok('quitada. La app ya no arranca sola: úsala con npm run go (o abrir.command).');
  if (fs.existsSync(R.log)) console.log(`  ${C.dim}El log se queda en ${R.log}; bórralo si quieres.${C.off}`);
  console.log('');
  process.exit(0);
}

if (args.includes('--parar') || args.includes('--stop')) {
  if (!instalado()) mal('No está instalada.', 'Si la app está abierta en una ventana, ciérrala con Ctrl+C.');
  if (!parar(R.agente)) mal('No se ha parado en 20 s; prueba otra vez en un momento.');
  ok('parada. Vuelve a arrancar sola al iniciar sesión, o ahora con npm run go.');
  console.log('');
  process.exit(0);
}

if (args.includes('--reiniciar') || args.includes('--restart')) {
  if (!instalado()) mal('No está instalada.', 'Instálala con: npm run servicio');
  deEstaCarpeta();
  await sinCopiaEnVentana();
  console.log(`  ${C.dim}construyendo la web…${C.off}`);
  if (!construirWeb(ROOT)) mal('La web no se ha podido construir; la app sigue con la versión anterior.');
  apuntarEstado(R.estado, ROOT);
  const err = recargar(R.agente);
  if (err) mal(`launchd no la ha vuelto a cargar: ${err}`);
  process.exit((await esperarYAbrir()) ? 0 : 1);
}

// ---------------------------------------------------------------------------
// Instalar (o reinstalar)
// ---------------------------------------------------------------------------
{
  const motivo = motivoParaNoInstalar({ plataforma: process.platform, uid: process.getuid?.(), autoInstalado: fs.existsSync(rutaAgenteAuto(os.homedir())) });
  if (motivo) mal(motivo);
}
deEstaCarpeta();
if (!['history.db', 'tennis.db'].some((f) => fs.existsSync(path.join(ROOT, 'data', f)))) {
  mal('Todavía no hay base de datos.', 'Arranca la app una vez con npm run go (la descarga) y vuelve a correr esto.');
}
// Otra copia de esta app que NO es el servicio (npm run dev en una ventana): dos servidores sobre
// la misma base, no. Se pregunta a la app y no solo al puerto: en un Mac, 127.0.0.1:7373 se puede
// ocupar aunque otro escuche en 0.0.0.0:7373 (security-reviewer, 4-dic). Si es el servicio,
// reinstalar lo reinicia.
await sinCopiaEnVentana();
if (!instalado()) {
  if (await pareceEstaApp(PUERTO)) mal(`La app ya está abierta en una ventana (${URL_APP}).`, 'Ciérrala con Ctrl+C en esa ventana y vuelve a correr: npm run servicio');
  if (await ocupado(PUERTO)) mal(`Otro programa está usando el puerto ${PUERTO}.`, `Ciérralo y vuelve a correr esto. Para ver cuál es: lsof -i tcp:${PUERTO} -sTCP:LISTEN`);
}

console.log(`  ${C.dim}construyendo la web (la sirve el propio servidor)…${C.off}`);
if (!construirWeb(ROOT)) mal('La web no se ha podido construir.', 'Prueba npm run go: instala lo que falte. Luego vuelve a correr esto.');
ok('web construida');

fs.mkdirSync(path.dirname(R.guion), { recursive: true });
fs.writeFileSync(R.guion, guionServicio({ root: ROOT, nodo: process.execPath, puerto: PUERTO, log: R.log }), { mode: 0o700 });
fs.chmodSync(R.guion, 0o700); // solo tuyo, también si ya existía con otros permisos
fs.mkdirSync(path.dirname(R.agente), { recursive: true });
fs.writeFileSync(R.agente, plistServicio({ guion: R.guion, log: R.log, root: ROOT }));
apuntarEstado(R.estado, ROOT);
const err = recargar(R.agente);
if (err) mal(`launchd no ha aceptado el servicio: ${err}`, `El fichero está en ${R.agente}. A mano: launchctl load -w "${R.agente}"`);
ok('instalada en launchd: arranca sola al iniciar sesión');

if (!(await esperarYAbrir())) process.exit(1);

console.log(
  `\n  Ya no hace falta dejar ninguna ventana abierta: ábrela cuando quieras en ${C.bold}${URL_APP}${C.off}\n` +
    `  (guárdala en favoritos). Las cuotas se refrescan solas al ritmo de tu plan.\n\n` +
    `  ${C.bold}npm run go${C.off}                     actualizar (trae los cambios y la reinicia)\n` +
    `  ${C.bold}npm run servicio -- --estado${C.off}   ver si está en marcha y su log\n` +
    `  ${C.bold}npm run servicio -- --parar${C.off}    pararla un momento (p. ej. antes de npm run restore)\n` +
    `  ${C.bold}npm run servicio -- --quitar${C.off}   volver a usarla en una ventana\n\n` +
    `  ${C.dim}Los resultados de los deportes de equipo los baja el servidor cada 6 h. El histórico del tenis\n` +
    `  no (su fuente está parada desde enero de 2026): para traer la base publicada, párala antes:\n` +
    `  npm run servicio -- --parar, npm run fetch-data -- --force y npm run go.${C.off}\n`,
);
