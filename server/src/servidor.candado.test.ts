// data-guardian (4-dic): un segundo servidor sobre la misma carpeta de datos abría la base, migraba y
// escribía antes de descubrir que el puerto estaba ocupado. Ahora toma el candado de la carpeta antes de
// abrir nada y, si lo tiene otro, sale sin tocar la base (y launchd lo reintenta sin daño).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import './test/setup.ts';

const SERVIDOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { tomarCandado } = await import('./db/candado.ts');

test('con el candado de su carpeta en otras manos, el servidor sale sin crear ni abrir la base', () => {
  const datos = fs.mkdtempSync(path.join(process.env.DATA_DIR!, 'dos-servidores-'));
  const c = tomarCandado(datos, { esperaMs: 0 })!;
  try {
    // Si el candado dejara de funcionar, el hijo arrancaría un servidor de verdad: sin red (test/sinRed.ts)
    // y poco tiempo (data-guardian, 4-dic). No se importa setup.ts: cambiaría el DATA_DIR.
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', './src/test/sinRed.ts', 'src/index.ts'], {
      cwd: SERVIDOR,
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        DATA_DIR: datos,
        PORT: '0',
        CANDADO_ESPERA_MS: '0',
        ODDS_API_KEY: '',
        AUTO_REFRESH_MINUTES: '0',
        RESULTS_REFRESH_HOURS: '0',
        BACKUP_HOURS: '0',
        NODE_OPTIONS: '--experimental-sqlite --disable-warning=ExperimentalWarning',
      },
    });
    assert.equal(r.status, 3, `salida ${r.status}; stderr: ${r.stderr.slice(-400)}`);
    assert.match(r.stderr, /Otra copia del servidor/);
    const bases = fs.readdirSync(datos).filter((f) => /\.db(-wal|-shm)?$/.test(f));
    assert.deepEqual(bases, [], 'ni history.db ni ledger.db: no se tocó la base');
  } finally {
    c.soltar();
  }
});
