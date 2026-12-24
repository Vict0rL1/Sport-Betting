// EL FALLO (24-dic): «Backtests nocturnos» llevaba en rojo desde al menos el 3 de noviembre sin que ningún
// modelo hubiera empeorado. La referencia del baloncesto se midió con 85.562 partidos y la base publicada
// tiene 8.346: son partidos distintos, y su log loss también. Un trabajo siempre rojo no avisa de nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import '../test/setup.ts';
import { ROOT } from '../config.ts';

type M = Record<string, { n: number; logLoss: number }>;
function comparar(ref: M, act: M) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'regresion-'));
  try {
    fs.writeFileSync(path.join(dir, 'r.json'), JSON.stringify(ref));
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify(act));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'regresion-backtests.mjs'), path.join(dir, 'r.json'), path.join(dir, 'a.json')], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
    return { codigo: r.status, texto: r.stdout + r.stderr };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const nfl = { n: 3781, logLoss: 0.6284 };

test('dos muestras distintas no se comparan: se avisa, y no es una regresión', () => {
  const r = comparar({ basketball: { n: 85562, logLoss: 0.5919 }, nfl }, { basketball: { n: 8346, logLoss: 0.6246 }, nfl });
  assert.equal(r.codigo, 0, r.texto);
  assert.match(r.texto, /basketball.*85562.*8346/);
  assert.match(r.texto, /::warning/);
});

test('una regresión de verdad, con la muestra que crece día a día, sigue fallando', () => {
  const r = comparar({ basketball: { n: 8346, logLoss: 0.6246 }, nfl }, { basketball: { n: 8700, logLoss: 0.631 }, nfl });
  assert.equal(r.codigo, 1);
  assert.match(r.texto, /✗ basketball/);
});

test('si no queda ningún deporte comparable, falla: una comprobación que no compara nada no puede salir en verde', () => {
  assert.equal(comparar({ nfl: { n: 100, logLoss: 0.6 } }, { nfl }).codigo, 1);
  assert.equal(comparar({}, { nfl }).codigo, 1);
});

test('la referencia guardada de la base publicada tiene los siete deportes', () => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'experiments', 'backtest_publicada.json'), 'utf8')) as M;
  for (const s of ['tennis', 'football', 'basketball', 'baseball', 'nfl', 'nhl', 'ufc']) assert.ok(j[s]?.n > 1000 && j[s].logLoss > 0.4 && j[s].logLoss < 1.2, s);
});
