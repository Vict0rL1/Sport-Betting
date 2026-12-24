// Un Mac de mentira para probar los guiones de scripts/ DE VERDAD, en su propio proceso (24-dic).
//
// Los guiones escriben junto a sí mismos (.env, data/, node_modules), preguntan por macOS y llaman a
// launchctl, open y npm. Así que se corre una COPIA de scripts/ en una carpeta temporal, con otro HOME,
// con esos tres comandos sustituidos y sin red: `fetch` solo contesta en las direcciones que se le digan.
//
// Lo que esto NO prueba: launchd, el Finder ni el sistema de ficheros de un Mac de verdad.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Se carga antes que el guion: la plataforma, la red del ordenador y quién contesta. */
const PRECARGA = `
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
Object.defineProperty(process, 'platform', { value: process.env.FALSO_PLATAFORMA });
os.networkInterfaces = () => ({ en0: [{ family: 'IPv4', internal: false, address: '192.0.2.2' }] });
syncBuiltinESMExports();
const vivos = JSON.parse(process.env.FALSO_VIVOS);
globalThis.fetch = async (url) => {
  if (!vivos.some((v) => String(url).startsWith(v))) throw new TypeError('fetch failed');
  return new Response('<title>Sports Predictor</title>');
};
`;

export interface Corrida {
  estado: number | null;
  /** stdout y stderr juntos, sin los códigos de color. */
  salida: string;
}

export interface MacFalso {
  root: string;
  home: string;
  /** El plist del servicio: existe si se ha puesto. */
  agente: string;
  ponerServicio(carpeta?: string): void;
  /** Sustituye un comando del sistema por un guion de bash. Las llamadas quedan en `llamadas()`. */
  comando(nombre: string, bash: string): void;
  llamadas(): string[];
  /** `vivos`: principios de URL que contestan como esta app. El resto, nadie. */
  correr(guion: string, args?: string[], opts?: { vivos?: string[]; plataforma?: string; env?: Record<string, string> }): Corrida;
}

/** `root` ya existente (un clon), o se crea uno con la copia de scripts/. */
export function macFalso(base: string, root?: string): MacFalso {
  const dir = fs.mkdtempSync(path.join(base, 'mac-'));
  // Con espacio y ñ, como una carpeta de verdad.
  const raiz = root ?? path.join(dir, 'Mis cosas ñ');
  if (!root) fs.cpSync(path.join(REPO, 'scripts'), path.join(raiz, 'scripts'), { recursive: true });
  const home = path.join(dir, 'home');
  const bin = path.join(dir, 'bin');
  const registro = path.join(dir, 'llamadas.log');
  const precarga = path.join(dir, 'precarga.mjs');
  for (const d of [home, bin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(precarga, PRECARGA);
  fs.writeFileSync(registro, '');
  const agente = path.join(home, 'Library', 'LaunchAgents', 'local.sports-predictor.app.plist');
  const mac: MacFalso = {
    root: raiz,
    home,
    agente,
    ponerServicio(carpeta = raiz) {
      fs.mkdirSync(path.dirname(agente), { recursive: true });
      fs.writeFileSync(agente, `<plist><dict><key>WorkingDirectory</key><string>${carpeta}</string></dict></plist>`);
    },
    comando(nombre, bash) {
      fs.writeFileSync(path.join(bin, nombre), `#!/bin/bash\necho "${nombre} $*" >> "$FALSO_REGISTRO"\n${bash}\n`, { mode: 0o755 });
    },
    llamadas: () => fs.readFileSync(registro, 'utf8').split('\n').filter(Boolean),
    correr(guion, args = [], { vivos = [], plataforma = 'darwin', env = {} } = {}) {
      const r = spawnSync(process.execPath, ['--import', pathToFileURL(precarga).href, path.join(raiz, 'scripts', guion), ...args], {
        cwd: raiz,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          HOME: home,
          TMPDIR: os.tmpdir(),
          GIT_ALLOW_PROTOCOL: 'file',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_SYSTEM: '/dev/null',
          FALSO_PLATAFORMA: plataforma,
          FALSO_VIVOS: JSON.stringify(vivos),
          FALSO_REGISTRO: registro,
          ...env,
        },
      });
      const color = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
      return { estado: r.status, salida: `${r.stdout}${r.stderr}`.replace(color, '') };
    },
  };
  // Por defecto, ninguno hace nada; `launchctl list` contesta «no cargado», así parar() no espera.
  mac.comando('launchctl', '[ "$1" = list ] && exit 1; exit 0');
  mac.comando('open', 'exit 0');
  mac.comando('npm', 'exit 0');
  return mac;
}
