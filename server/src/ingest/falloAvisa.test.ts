// Revisión de seguridad (24-dic): estos guiones acababan con process.exit(1) al fallar, y conRegistro
// (ingest/runs.ts) manda el aviso sin esperarlo: el proceso moría antes de que saliera. Aquí se ejecutan de
// verdad y fallan de verdad: sin red (solo esta máquina) y con una base vacía de usar y tirar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import '../test/setup.ts';

const SERVER = path.join(import.meta.dirname, '..', '..');
const POR_DEPORTE = ['--skip-odds', '--seasons', '1'];
/** [fuente en ingestion_runs, guion, argumentos, lo que dice por la salida de errores] */
const GUIONES: [string, string, string[], RegExp][] = [
  ['update-data:fb', 'football/scripts/updateData.ts', POR_DEPORTE, /update-data:fb falló/],
  ['update-data:bb', 'basketball/scripts/updateData.ts', POR_DEPORTE, /update-data:bb falló/],
  ['update-data:bsb', 'baseball/scripts/updateData.ts', POR_DEPORTE, /update-data:bsb falló/],
  ['update-data', 'scripts/update-data.ts', ['--skip-odds'], /update-data failed/],
  ['nhl-sportsdataverse', 'scripts/nhl.ts', ['ingestar', '--skip-odds'], /✗ /],
  ['ufc-greco1899', 'scripts/ufc.ts', ['ingestar', '--skip-odds'], /✗ /],
];

for (const [fuente, guion, args, dice] of GUIONES) {
  test(`${fuente}: si falla, el aviso llega a los canales de fuera y el proceso acaba solo con código 1`, async () => {
    const avisos: { titulo: string }[] = [];
    const receptor = http.createServer((req, res) => {
      let cuerpo = '';
      req.on('data', (d) => (cuerpo += d));
      req.on('end', () => {
        avisos.push(JSON.parse(cuerpo));
        res.end('ok');
      });
    });
    await new Promise<void>((ok) => receptor.listen(0, '127.0.0.1', ok));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fallo-avisa-'));
    const sinRed = path.join(dir, 'sin-red.mjs');
    fs.writeFileSync(sinRed, "const real = fetch;\nglobalThis.fetch = async (u, i) => { if (new URL(u).hostname === '127.0.0.1') return real(u, i); throw new TypeError('fetch failed'); };\n");
    // Cada canal, dicho aquí: lo que falte lo pondría el .env de la raíz, y una prueba avisaría de verdad.
    const canales = { WEBHOOK_URL: `http://127.0.0.1:${(receptor.address() as AddressInfo).port}/aviso`, TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '', SMTP_HOST: '', SMTP_FROM: '', SMTP_TO: '', VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '' };
    try {
      const hijo = spawn(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(sinRed).href, path.join(SERVER, 'src', guion), ...args], {
        cwd: SERVER,
        env: { ...process.env, NODE_OPTIONS: '--experimental-sqlite --disable-warning=ExperimentalWarning', DATA_DIR: dir, BACKUP_DIR: path.join(dir, 'backups'), ...canales },
        stdio: ['ignore', 'ignore', 'pipe'],
        timeout: 60_000, // si algo lo mantuviera vivo: acabaría por señal y `codigo` sería null
      });
      let errores = '';
      hijo.stderr.on('data', (d) => (errores += d));
      const codigo = await new Promise((ok) => hijo.on('close', ok));
      assert.equal(codigo, 1, errores);
      assert.match(errores, dice);
      assert.deepEqual(avisos.map((a) => a.titulo), [`Trabajo de datos fallido: ${fuente}`]);
    } finally {
      receptor.closeAllConnections();
      receptor.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
