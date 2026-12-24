// Los guiones de scripts/ con la app en segundo plano puesta (24-dic). Varios daban consejos pensados para la
// app en una ventana: `npm run dev`, que con el servicio se niega; una dirección de móvil que no puede cargar.
// Corren de verdad, en una carpeta temporal y con macOS, launchctl y npm de mentira (test/macFalso.ts).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { macFalso } from '../test/macFalso.ts';

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'con-servicio-'));
after(() => fs.rmSync(BASE, { recursive: true, force: true }));

const SERVICIO = 'http://127.0.0.1:7373/';

for (const [guion, args] of [
  ['demo.mjs', ['--off']],
  ['demo.mjs', ['--on']],
  ['ahorro.mjs', ['--minutos=720']],
  ['ahorro.mjs', ['--auto']],
] as const) {
  test(`${guion} ${args[0]}: el reinicio que propone es npm run go con el servicio y npm run dev sin él`, () => {
    const mac = macFalso(BASE);
    const sin = mac.correr(guion, [...args]);
    assert.equal(sin.estado, 0, sin.salida);
    assert.match(sin.salida, /Reinicia para aplicarlo:\s+npm run dev/);
    mac.ponerServicio();
    const con = mac.correr(guion, [...args]);
    assert.equal(con.estado, 0, con.salida);
    assert.match(con.salida, /Reinicia para aplicarlo:\s+npm run go/);
    assert.doesNotMatch(con.salida, /npm run dev/, 'con el servicio, npm run dev se niega y no aplica nada');
  });
}

test('phone con el servicio: dice que solo escucha en este ordenador y cómo abrirla, sin dirección de red ni cortafuegos', () => {
  const mac = macFalso(BASE);
  mac.ponerServicio();
  const r = mac.correr('phone.mjs', [], { vivos: ['http://localhost:7373/', SERVICIO] });
  assert.equal(r.estado, 0, r.salida);
  assert.doesNotMatch(r.salida, /192\.0\.2\.2/, 'esa dirección no puede cargar nunca');
  assert.doesNotMatch(r.salida, /cortafuegos/);
  assert.match(r.salida, /solo escucha en este ordenador/);
  assert.match(r.salida, /npm run servicio -- --quitar\n\s+DEV_LAN=on npm run dev/);
});

test('phone con el servicio parado y la app abierta en una ventana: la dirección de la ventana', () => {
  const mac = macFalso(BASE);
  mac.ponerServicio();
  const r = mac.correr('phone.mjs', [], { vivos: ['http://localhost:7373/', 'http://localhost:7374/', 'http://192.0.2.2:7373/'] });
  assert.match(r.salida, /✅ http:\/\/192\.0\.2\.2:7373/);
  // Con contraseña /api contesta 401, pero la app se reconoce igual por lo que no la pide.
  const conClave = mac.correr('phone.mjs', [], { vivos: ['http://localhost:7373/', 'http://127.0.0.1:7374/', 'http://192.0.2.2:7373/'] });
  assert.match(conClave.salida, /✅ http:\/\/192\.0\.2\.2:7373/);
});

test('phone: la web y la API en el mismo puerto (npm start) no es «la API no está corriendo»', () => {
  const mac = macFalso(BASE);
  const r = mac.correr('phone.mjs', [], { vivos: ['http://localhost:7373/', 'http://192.0.2.2:7373/'], plataforma: 'linux' });
  assert.match(r.salida, /✅ la API está corriendo/, r.salida);
  assert.match(r.salida, /✅ http:\/\/192\.0\.2\.2:7373/);
});

test('phone: si la app contesta aquí pero no en la dirección de la red, no le pone ✅ ni culpa al cortafuegos', () => {
  const mac = macFalso(BASE);
  const r = mac.correr('phone.mjs', [], { vivos: ['http://localhost:7373/', 'http://localhost:7374/'], plataforma: 'linux' });
  assert.match(r.salida, /❌ http:\/\/192\.0\.2\.2:7373/, r.salida);
  assert.match(r.salida, /DEV_LAN=on npm run dev/);
  assert.doesNotMatch(r.salida, /cortafuegos/, 'la propia máquina tampoco llega: no es el cortafuegos');
});

test('update-all con el servicio en marcha: no toca el tenis (empieza vaciándolo) y hace los demás', () => {
  const mac = macFalso(BASE);
  mac.ponerServicio();
  const r = mac.correr('update-all.mjs', ['--skip-odds'], { vivos: [SERVICIO] });
  assert.equal(r.estado, 0, r.salida);
  assert.deepEqual(
    mac.llamadas().filter((l) => l.startsWith('npm run')).map((l) => l.split(' ')[2]),
    ['update-data:fb', 'update-data:bb', 'update-data:bsb', 'update-data:naf', 'update-data:nhl', 'update-data:ufc'],
  );
  assert.match(r.salida, /Tenis.*saltado/);
  assert.match(r.salida, /npm run servicio -- --parar/);
});

test('update-all solo de tenis con el servicio en marcha: se niega', () => {
  const mac = macFalso(BASE);
  mac.ponerServicio();
  const r = mac.correr('update-all.mjs', ['--only', 'tennis'], { vivos: [SERVICIO] });
  assert.equal(r.estado, 1, r.salida);
  assert.deepEqual(mac.llamadas(), []);
});

test('update-all con el servicio parado, sin él, o con el de otra carpeta: el tenis entra', () => {
  const parado = macFalso(BASE);
  parado.ponerServicio();
  const sin = macFalso(BASE);
  const otra = macFalso(BASE);
  otra.ponerServicio('/otra/carpeta');
  for (const [mac, vivos] of [[parado, []], [sin, [SERVICIO]], [otra, [SERVICIO]]] as const) {
    const r = mac.correr('update-all.mjs', ['--only', 'tennis'], { vivos: [...vivos] });
    assert.equal(r.estado, 0, r.salida);
    assert.deepEqual(mac.llamadas(), ['npm run update-data --']);
  }
});
