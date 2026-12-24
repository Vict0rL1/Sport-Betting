// Lote A (revisión del 8 de octubre de 2026): lo que la puerta hacía mal.
//
//   A1  En producción la web entera quedaba detrás de la puerta: `/`, los assets y las rutas
//       de la SPA devolvían 401 y no había forma de llegar a la pantalla de entrada.
//   A2  El límite de intentos se saltaba con `X-Forwarded-For`, bloqueaba al dueño aunque
//       trajera una sesión válida, y su Map crecía sin tope.
//   A3  Basic Auth se saltaba el TOTP, y la API podía apagar `auth.totp` y `auth.sesiones`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../test/setup.ts';

const { buildApp } = await import('../app.ts');
const { configAuth } = await import('./mode.ts');
const { LimiteDeIntentos } = await import('./rateLimit.ts');
const { totp, base32Encode } = await import('./totp.ts');
const { featureEncendida, reiniciarFeatures, estadoFeatures, CLAVE_ANULACIONES } = await import('../features.ts');
const { getMeta, setMeta } = await import('../db.ts');

const PASSWORD = 'una-frase-larga-y-propia';
const ENTORNO = { APP_AUTH: 'on', APP_PASSWORD: PASSWORD, NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const basic = (clave = PASSWORD) => 'Basic ' + Buffer.from(`victor:${clave}`).toString('base64');
const soloToken = (sc: string) => sc.split(';')[0];

function reloj() {
  let t = 1_700_000_000_000;
  return { ahora: () => t, avanzar: (ms: number) => (t += ms) };
}

async function appConAuth(extra: Partial<NodeJS.ProcessEnv> = {}, limite = new LimiteDeIntentos(), opciones: { webDist?: string } = {}) {
  const entorno = { ...ENTORNO, ...extra } as NodeJS.ProcessEnv;
  return buildApp({ auth: { config: configAuth(entorno), limite }, servirWeb: !!opciones.webDist, webDist: opciones.webDist, logger: false, entorno });
}

/** Una web construida de mentira: el index, un asset y el service worker. */
function webDeMentira(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Sports Predictor</title><script src="/assets/x.js"></script>');
  fs.writeFileSync(path.join(dir, 'assets', 'x.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, 'sw.js'), '// sw');
  return dir;
}

// ---------------------------------------------------------------------------
// A1
// ---------------------------------------------------------------------------
test('A1: con la puerta activa, la web construida se sirve sin credenciales y la API no', async () => {
  const app = await appConAuth({}, new LimiteDeIntentos(), { webDist: webDeMentira() });
  const html = { accept: 'text/html' };
  const portada = await app.inject({ method: 'GET', url: '/', headers: html });
  assert.equal(portada.statusCode, 200, `GET / → ${portada.statusCode} ${portada.body}`);
  assert.match(portada.body, /Sports Predictor/);
  assert.equal((await app.inject({ method: 'GET', url: '/assets/x.js' })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/sw.js' })).statusCode, 200);
  // Una ruta de la SPA recargada: el index, para que React decida.
  const spa = await app.inject({ method: 'GET', url: '/apuestas', headers: html });
  assert.equal(spa.statusCode, 200);
  assert.match(spa.body, /Sports Predictor/);
  // La API sigue cerrada: un endpoint mal escrito es 401 sin credenciales (no se dice qué
  // rutas existen) y un 404 JSON con ellas; nunca la página.
  assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).statusCode, 401);
  const typo = await app.inject({ method: 'GET', url: '/api/typo', headers: html });
  assert.equal(typo.statusCode, 401);
  assert.equal(typo.json().error, 'Contraseña requerida');
  const typoDentro = await app.inject({ method: 'GET', url: '/api/typo', headers: { ...html, authorization: basic() } });
  assert.equal(typoDentro.statusCode, 404);
  assert.equal(typoDentro.json().error, 'Ruta no encontrada: /api/typo');
  // Lo que no es estático sigue detrás: la especificación y el visor.
  assert.equal((await app.inject({ method: 'GET', url: '/openapi.json' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/apuestas', payload: {} })).statusCode, 401);
  await app.close();
});

// ---------------------------------------------------------------------------
// A2
// ---------------------------------------------------------------------------
test('A2: fuera de producción, rotar X-Forwarded-For no evita el bloqueo (cuenta el socket)', async () => {
  const r = reloj();
  const app = await appConAuth({}, new LimiteDeIntentos({ ahora: r.ahora }));
  let ultimo = 0;
  for (let i = 1; i <= 6; i++) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'mal' }, headers: { 'x-forwarded-for': `203.0.113.${i}` } });
    ultimo = res.statusCode;
  }
  assert.equal(ultimo, 429, 'a la quinta, bloqueada aunque cada intento traiga otra X-Forwarded-For');
  // Y otro socket NO está bloqueado: el límite es por dirección de verdad.
  const otro = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD }, remoteAddress: '198.51.100.7' });
  assert.equal(otro.statusCode, 200);
  await app.close();
});

test('A2: en producción cuenta Fly-Client-IP (lo pone Fly), y X-Forwarded-For no cambia nada', async () => {
  const r = reloj();
  const app = await appConAuth({ NODE_ENV: 'production' }, new LimiteDeIntentos({ ahora: r.ahora }));
  let ultimo = 0;
  for (let i = 1; i <= 6; i++) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { password: 'mal' },
      headers: { 'fly-client-ip': '203.0.113.9', 'x-forwarded-for': `203.0.113.${i}, 10.0.0.1` },
    });
    ultimo = res.statusCode;
  }
  assert.equal(ultimo, 429);
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { 'fly-client-ip': '203.0.113.9' } })).statusCode, 429, 'la dirección de Fly sigue bloqueada');
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { 'fly-client-ip': '203.0.113.10', authorization: basic() } })).statusCode, 200, 'otra dirección de Fly entra');
  await app.close();
});

test('A2: una sesión válida entra aunque su dirección esté bloqueada', async () => {
  const r = reloj();
  const app = await appConAuth({}, new LimiteDeIntentos({ ahora: r.ahora }));
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } });
  const cookie = soloToken(String(login.headers['set-cookie']));
  for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'mal' } });
  assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).statusCode, 429, 'sin sesión, bloqueada');
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { cookie } })).statusCode, 200, 'con la sesión del dueño, dentro');
  await app.close();
});

test('A2: el limitador poda lo caducado y acota el número de direcciones', () => {
  const r = reloj();
  const limite = new LimiteDeIntentos({ ahora: r.ahora, maxDirecciones: 3 });
  for (let i = 0; i < 10; i++) limite.fallo(`10.0.0.${i}`);
  assert.ok(limite.tamano() <= 3, `${limite.tamano()} direcciones guardadas con tope 3`);
  // Lo caducado (fuera de la ventana y sin bloqueo vivo) desaparece.
  r.avanzar(16 * 60_000);
  limite.fallo('10.0.0.99');
  assert.equal(limite.tamano(), 1);
});

// ---------------------------------------------------------------------------
// A3
// ---------------------------------------------------------------------------
test('A3: con TOTP configurado, Basic Auth exige además el código en X-TOTP-Code', async () => {
  const secreto = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
  const r = reloj();
  const limite = new LimiteDeIntentos({ ahora: r.ahora });
  const app = await appConAuth({ TOTP_SECRET: secreto }, limite);
  const sin = await app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic() } });
  assert.equal(sin.statusCode, 401, 'la contraseña sola ya no abre');
  assert.equal(sin.json().totp, true);
  const mal = await app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic(), 'x-totp-code': '000000' } });
  assert.equal(mal.statusCode, 401);
  assert.equal(limite.bloqueadas(), 0);
  const bien = await app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic(), 'x-totp-code': totp(secreto) } });
  assert.equal(bien.statusCode, 200);
  // Y un código válido con la contraseña mala sigue siendo 401 (las dos cosas, siempre).
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic('nope'), 'x-totp-code': totp(secreto) } })).statusCode, 401);
  await app.close();
});

test('A3: los interruptores auth.*, seguridad.* y politica.versionada son de arranque: la API no los cambia y la base no los anula', async () => {
  const app = await appConAuth();
  const h = { authorization: basic() };
  // politica.versionada también (decisión del dueño, 3 de noviembre): apagarla cambiaba la política
  // guardada por las constantes de fábrica y dejaba las apuestas sin versión de política.
  for (const nombre of ['auth.totp', 'auth.sesiones', 'seguridad.cabeceras', 'seguridad.errorLog', 'politica.versionada']) {
    const res = await app.inject({ method: 'PATCH', url: `/api/features/${nombre}`, payload: { on: false }, headers: h });
    assert.equal(res.statusCode, 403, `${nombre}: ${res.statusCode} ${res.body}`);
  }
  // Uno normal sigue pudiéndose anular.
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/features/api.docs', payload: { on: false }, headers: h })).statusCode, 200);
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/features/api.docs', payload: { on: null }, headers: h })).statusCode, 200);
  const f = (await app.inject({ method: 'GET', url: '/api/features', headers: h })).json().features as Record<string, { soloArranque?: boolean }>;
  assert.equal(f['auth.totp'].soloArranque, true);
  assert.equal(f['seguridad.cabeceras'].soloArranque, true);
  assert.equal(f['api.docs'].soloArranque, false);
  assert.equal(f['politica.versionada'].soloArranque, true);
  await app.close();

  // Una anulación guardada en la base (de antes de este arreglo) para esos nombres se ignora.
  reiniciarFeatures(undefined, { 'auth.totp': false, 'auth.sesiones': false, 'api.docs': false, 'politica.versionada': false });
  try {
    assert.equal(featureEncendida('auth.totp'), true);
    assert.equal(featureEncendida('politica.versionada'), true, 'una anulación guardada de antes no cambia la política');
    assert.equal(featureEncendida('auth.sesiones'), true);
    assert.equal(featureEncendida('api.docs'), false, 'las demás anulaciones siguen valiendo');
    assert.equal(estadoFeatures()['auth.totp'].anulada, false);
    assert.equal(estadoFeatures()['politica.versionada'].anulada, false);
    assert.equal(estadoFeatures()['politica.versionada'].on, true);
  } finally {
    reiniciarFeatures();
  }
});

test('A3: una anulación guardada de antes para un interruptor de arranque se puede quitar (on: null), y nada más (revisión security del 3 de noviembre)', async () => {
  // Guardada por el código de antes: no cuenta, pero sin esto se quedaba para siempre en el libro mayor.
  setMeta(CLAVE_ANULACIONES, JSON.stringify({ 'politica.versionada': false, 'api.docs': false }));
  reiniciarFeatures();
  const app = await appConAuth();
  const h = { authorization: basic() };
  try {
    for (const on of [true, false]) {
      const res = await app.inject({ method: 'PATCH', url: '/api/features/politica.versionada', payload: { on }, headers: h });
      assert.equal(res.statusCode, 403, `on: ${on}`);
    }
    const quitar = await app.inject({ method: 'PATCH', url: '/api/features/politica.versionada', payload: { on: null }, headers: h });
    assert.equal(quitar.statusCode, 200, quitar.body);
    assert.equal(quitar.json().on, true);
    assert.deepEqual(JSON.parse(getMeta(CLAVE_ANULACIONES) ?? '{}'), { 'api.docs': false }, 'se va la de arranque; las demás se quedan');
  } finally {
    await app.close();
    setMeta(CLAVE_ANULACIONES, '{}');
    reiniciarFeatures();
  }
});

test('con features.anulaciones ilegible, un PATCH responde 409 y no pisa lo guardado (revisión data-guardian del 3 de noviembre)', async () => {
  setMeta(CLAVE_ANULACIONES, '{roto');
  reiniciarFeatures();
  const app = await appConAuth();
  const h = { authorization: basic() };
  try {
    const res = await app.inject({ method: 'PATCH', url: '/api/features/api.docs', payload: { on: false }, headers: h });
    assert.equal(res.statusCode, 409, res.body);
    assert.match(res.json().error, /no se puede leer/);
    assert.equal(getMeta(CLAVE_ANULACIONES), '{roto', 'lo guardado, intacto');
  } finally {
    await app.close();
    setMeta(CLAVE_ANULACIONES, '{}');
    reiniciarFeatures();
  }
});

test('si SQLite rechaza guardar una anulación, el PATCH falla y ni lo guardado ni lo que aplica la app cambian (auditoría paralela del 3 de noviembre)', async () => {
  const { getDb } = await import('../db.ts');
  const { LEDGER_SCHEMA } = await import('../db/layout.ts');
  setMeta(CLAVE_ANULACIONES, JSON.stringify({ 'estrategias.laboratorio': false, 'api.docs': false }));
  reiniciarFeatures();
  const app = await appConAuth();
  const h = { authorization: basic() };
  const db = getDb();
  // Un rechazo de verdad de SQLite (como un disco lleno o una base de solo lectura), en la misma
  // conexión que usa la app: un trigger temporal sobre los ajustes del libro mayor.
  const rechazar = () => {
    for (const ev of ['INSERT', 'UPDATE']) db.exec(`CREATE TEMP TRIGGER rechaza_${ev.toLowerCase()} BEFORE ${ev} ON ${LEDGER_SCHEMA}.settings WHEN NEW.key = '${CLAVE_ANULACIONES}' BEGIN SELECT RAISE(ABORT, 'escritura rechazada (prueba)'); END`);
  };
  const aceptar = () => db.exec('DROP TRIGGER IF EXISTS temp.rechaza_insert; DROP TRIGGER IF EXISTS temp.rechaza_update;');
  const enMarcha = async () => (await app.inject({ method: 'GET', url: '/api/features', headers: h })).json().features as Record<string, { on: boolean; anulada: boolean }>;
  try {
    rechazar();
    // Encender, rechazado.
    const enc = await app.inject({ method: 'PATCH', url: '/api/features/estrategias.laboratorio', payload: { on: true }, headers: h });
    assert.equal(enc.statusCode, 500, enc.body);
    assert.doesNotMatch(enc.body, /escritura rechazada|SQLITE/, 'el detalle interno no sale en la respuesta');
    assert.deepEqual(JSON.parse(getMeta(CLAVE_ANULACIONES) ?? '{}'), { 'estrategias.laboratorio': false, 'api.docs': false }, 'guardado: igual');
    assert.equal(featureEncendida('estrategias.laboratorio'), false, 'en marcha: sigue apagado');
    assert.equal((await enMarcha())['estrategias.laboratorio'].on, false);
    assert.equal(featureEncendida('api.docs'), false, 'la otra anulación, igual');
    // Un PATCH de otro interruptor que sí se guarda no guarda de rebote el cambio rechazado (revisión
    // security del 3 de noviembre: antes se volvía permanente sin que nadie lo pidiera).
    aceptar();
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/features/api.docs', payload: { on: null }, headers: h })).statusCode, 200);
    assert.deepEqual(JSON.parse(getMeta(CLAVE_ANULACIONES) ?? '{}'), { 'estrategias.laboratorio': false }, 'el rechazado no se cuela');
    // Con la escritura aceptada, cambian las dos cosas.
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/features/estrategias.laboratorio', payload: { on: true }, headers: h })).statusCode, 200);
    assert.equal(JSON.parse(getMeta(CLAVE_ANULACIONES) ?? '{}')['estrategias.laboratorio'], true);
    assert.equal(featureEncendida('estrategias.laboratorio'), true);
    // Apagar, rechazado.
    rechazar();
    const apa = await app.inject({ method: 'PATCH', url: '/api/features/estrategias.laboratorio', payload: { on: false }, headers: h });
    assert.equal(apa.statusCode, 500, apa.body);
    assert.equal(JSON.parse(getMeta(CLAVE_ANULACIONES) ?? '{}')['estrategias.laboratorio'], true, 'guardado: sigue encendido');
    assert.equal(featureEncendida('estrategias.laboratorio'), true, 'en marcha: sigue encendido');
    assert.equal((await enMarcha())['estrategias.laboratorio'].on, true);
    // Apagar Ajustes con la escritura rechazada no deja al dueño fuera de la API de Ajustes (antes:
    // en marcha apagado, y el siguiente PATCH o PUT /api/ajustes daba 404 hasta reiniciar).
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/features/interfaz.ajustes', payload: { on: false }, headers: h })).statusCode, 500);
    assert.equal(featureEncendida('interfaz.ajustes'), true);
    aceptar();
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/features/interfaz.ajustes', payload: { on: null }, headers: h })).statusCode, 200, 'Ajustes sigue respondiendo');
    // PUT, que sí mira el interruptor (GET no).
    assert.equal((await app.inject({ method: 'PUT', url: '/api/ajustes', payload: { tema: 'oscuro' }, headers: h })).statusCode, 200);
  } finally {
    aceptar();
    await app.close();
    setMeta(CLAVE_ANULACIONES, '{}');
    reiniciarFeatures();
  }
});

test('un nombre heredado de Object.prototype no es un interruptor: 404 y nada guardado (revisión security del 3 de noviembre)', async () => {
  setMeta(CLAVE_ANULACIONES, '{}');
  reiniciarFeatures();
  const app = await appConAuth();
  const h = { authorization: basic() };
  try {
    for (const nombre of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      const res = await app.inject({ method: 'PATCH', url: `/api/features/${nombre}`, payload: { on: false }, headers: h });
      assert.equal(res.statusCode, 404, `${nombre}: ${res.statusCode} ${res.body}`);
    }
    assert.deepEqual(JSON.parse(getMeta(CLAVE_ANULACIONES) ?? '{}'), {}, 'ninguna clave basura en el libro mayor');
  } finally {
    await app.close();
    reiniciarFeatures();
  }
});

test('B6: una cookie sp_session indescifrable no es un 500: se ignora y la puerta responde 401', async () => {
  const app = await appConAuth();
  const res = await app.inject({ method: 'GET', url: '/api/health', headers: { cookie: 'sp_session=%E0%A4%A; otra=%' } });
  assert.equal(res.statusCode, 401, res.body);
  const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: 'sp_session=%E0%A4%A' } });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().dentro, false);
  await app.close();
});

// ---------------------------------------------------------------------------
// D7 (lote D): un asset que ya no existe no es la página
// ---------------------------------------------------------------------------
test('D7: /assets/* y /flags/* que no existen son 404, no el index (la carga diferida falla en voz alta)', async () => {
  const app = await appConAuth({}, new LimiteDeIntentos(), { webDist: webDeMentira() });
  const viejo = await app.inject({ method: 'GET', url: '/assets/index-abc123.js' });
  assert.equal(viejo.statusCode, 404, `→ ${viejo.statusCode} ${viejo.headers['content-type']}`);
  assert.doesNotMatch(viejo.body, /Sports Predictor/);
  assert.equal((await app.inject({ method: 'GET', url: '/flags/zz.svg' })).statusCode, 404);
  // Lo demás sigue igual: el asset que existe y la ruta de la SPA.
  assert.equal((await app.inject({ method: 'GET', url: '/assets/x.js' })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/futbol/epl', headers: { accept: 'text/html' } })).statusCode, 200);
  await app.close();
});

// ---------------------------------------------------------------------------
// G12 (lote G): /api/auth/me no le dice el usuario a quien no ha entrado
// ---------------------------------------------------------------------------
test('G12: /api/auth/me sin sesión no lleva el usuario; con sesión, sí', async () => {
  const app = await appConAuth();
  const fuera = (await app.inject({ method: 'GET', url: '/api/auth/me' })).json() as Record<string, unknown>;
  assert.equal(fuera.dentro, false);
  assert.equal('usuario' in fuera, false, `fuera: ${JSON.stringify(fuera)}`);
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } });
  assert.equal(login.statusCode, 200, login.body);
  const cookie = String(login.headers['set-cookie']).split(';')[0];
  const dentro = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).json() as Record<string, unknown>;
  assert.equal(dentro.dentro, true);
  assert.equal(typeof dentro.usuario, 'string');
  await app.close();
});

// ---------------------------------------------------------------------------
// Lote H: una sesión vale para la entrada con la que se abrió, y el error no delata la contraseña
// ---------------------------------------------------------------------------
const SECRETO = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

async function entrar(extra: Partial<NodeJS.ProcessEnv> = {}, password = PASSWORD) {
  const app = await appConAuth(extra);
  const codigo = extra.TOTP_SECRET ? totp(extra.TOTP_SECRET) : undefined;
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password, codigo } });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = soloToken(String(r.headers['set-cookie']));
  await app.close();
  return cookie;
}
const entra = async (cookie: string, extra: Partial<NodeJS.ProcessEnv> = {}) => {
  const app = await appConAuth(extra);
  const r = await app.inject({ method: 'GET', url: '/api/health', headers: { cookie } });
  const me = (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).json();
  await app.close();
  return { status: r.statusCode, dentro: me.dentro as boolean };
};

test('H2: reiniciar con la misma entrada no echa a nadie', async () => {
  const cookie = await entrar();
  assert.deepEqual(await entra(cookie), { status: 200, dentro: true });
});

test('H2: tras cambiar APP_PASSWORD, una sesión abierta con la vieja ya no entra', async () => {
  const cookie = await entrar();
  assert.deepEqual(await entra(cookie, { APP_PASSWORD: 'otra-frase-larga-y-nueva' }), { status: 401, dentro: false });
});

test('H2: tras activar TOTP, una sesión abierta sin segundo factor ya no entra; con él, sí', async () => {
  const sinTotp = await entrar();
  assert.deepEqual(await entra(sinTotp, { TOTP_SECRET: SECRETO }), { status: 401, dentro: false });
  const conTotp = await entrar({ TOTP_SECRET: SECRETO });
  assert.deepEqual(await entra(conTotp, { TOTP_SECRET: SECRETO }), { status: 200, dentro: true });
});

test('H2: con solo la base (una copia robada) no se puede comprobar una contraseña: la huella va atada al token', async () => {
  const { getDb } = await import('../db.ts');
  const { createHash, createHmac, scryptSync } = await import('node:crypto');
  const { materialDeEntrada } = await import('./sessions.ts');
  await entrar();
  await entrar();
  const filas = getDb().prepare('SELECT token_hash, huella FROM sessions ORDER BY id DESC LIMIT 2').all() as { token_hash: string; huella: string | null }[];
  assert.equal(filas.length, 2);
  assert.ok(filas.every((f) => typeof f.huella === 'string' && f.huella.startsWith('v1$')), String(filas.map((f) => f.huella)));
  assert.notEqual(filas[0].huella, filas[1].huella);
  // Quien tiene la base y acierta la contraseña no puede confirmarlo con nada de lo que hay en ella.
  const material = materialDeEntrada(configAuth(ENTORNO), false);
  for (const f of filas) {
    const h = f.huella!;
    assert.equal(h.includes(PASSWORD), false);
    const partes = h.split('$');
    const conLoDeLaBase = [
      createHash('sha256').update(material).digest('base64url'),
      createHmac('sha256', f.token_hash).update(material).digest('base64url'),
      ...partes.slice(1, -1).map((sal) => scryptSync(material, Buffer.from(sal, 'base64url'), 32).toString('base64url')),
    ];
    for (const intento of conLoDeLaBase) assert.equal(h.endsWith(intento), false, 'la huella se puede comprobar sin el token');
  }
});

test('H2: una sesión de antes del arreglo (sin huella) no entra', async () => {
  const { getDb } = await import('../db.ts');
  const cookie = await entrar();
  getDb().prepare('UPDATE sessions SET huella = NULL WHERE id = (SELECT MAX(id) FROM sessions)').run();
  assert.deepEqual(await entra(cookie), { status: 401, dentro: false });
});

test('H2: una sesión rechazada por la entrada nueva se revoca: no vuelve si se deshace el cambio', async () => {
  const cookie = await entrar();
  assert.deepEqual(await entra(cookie, { TOTP_SECRET: SECRETO }), { status: 401, dentro: false });
  // Se quita el TOTP (el móvil perdido): la configuración vuelve a ser la de antes.
  assert.deepEqual(await entra(cookie), { status: 401, dentro: false }, 'la sesión vieja no resucita');
});

test('H2: la lista de sesiones no enseña una sesión rechazada por la entrada nueva', async () => {
  const vieja = await entrar();
  const nuevaClave = 'otra-frase-larga-y-nueva';
  const app = await appConAuth({ APP_PASSWORD: nuevaClave });
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { cookie: vieja } })).statusCode, 401);
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: nuevaClave } });
  const cookie = soloToken(String(login.headers['set-cookie']));
  const lista = (await app.inject({ method: 'GET', url: '/api/auth/sessions', headers: { cookie } })).json() as { sesiones: { id: number; actual: boolean }[] };
  assert.equal(lista.sesiones.some((x) => x.actual), true);
  const { getDb } = await import('../db.ts');
  const idVieja = (getDb().prepare('SELECT id FROM sessions WHERE revoked_at IS NOT NULL ORDER BY id DESC LIMIT 1').get() as { id: number } | undefined)?.id;
  assert.ok(idVieja, 'la vieja quedó revocada');
  assert.equal(lista.sesiones.some((x) => x.id === idVieja), false);
  await app.close();
});

test('H3: con TOTP, la contraseña mala y el código malo dan la misma respuesta al entrar', async () => {
  const app = await appConAuth({ TOTP_SECRET: SECRETO });
  const malaClave = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'no-es-esta-frase', codigo: totp(SECRETO) } });
  const malCodigo = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD, codigo: '000000' } });
  assert.equal(malaClave.statusCode, 401);
  assert.deepEqual([malCodigo.statusCode, malCodigo.json()], [malaClave.statusCode, malaClave.json()]);
  await app.close();
});

test('H3: con TOTP, Basic Auth tampoco dice si la contraseña era buena', async () => {
  const app = await appConAuth({ TOTP_SECRET: SECRETO });
  const malaClave = await app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic('no-es-esta-frase') } });
  const sinCodigo = await app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic() } });
  assert.equal(malaClave.statusCode, 401);
  assert.deepEqual([sinCodigo.statusCode, sinCodigo.json()], [malaClave.statusCode, malaClave.json()]);
  assert.match(String(sinCodigo.json().error), /X-TOTP-Code/, 'la pista de la cabecera, siempre');
  await app.close();
});

test('H2: el token cabe en un bloque de HMAC (≤ 64 bytes): si no, la clave sería su SHA-256, que está en la base', async () => {
  const { crearSesion, materialDeEntrada } = await import('./sessions.ts');
  const { token } = crearSesion({}, materialDeEntrada(configAuth(ENTORNO), false));
  assert.ok(Buffer.byteLength(token) <= 64, `${Buffer.byteLength(token)} bytes`);
});

// Lote I, I4: tras cambiar una contraseña filtrada, una sesión robada que no se use mientras tanto
// sigue viva (la huella no se puede comprobar sin su token). «Cerrar las demás» las cierra de una vez.
test('I4: cerrar las demás sesiones deja solo la actual', async () => {
  const app = await appConAuth();
  const login = async () => soloToken(String((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } })).headers['set-cookie']));
  const [mia, otra, otraMas] = [await login(), await login(), await login()];
  const r = await app.inject({ method: 'POST', url: '/api/auth/sessions/revoke-others', headers: { cookie: mia } });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(r.json().cerradas >= 2, r.body);
  for (const c of [otra, otraMas]) assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { cookie: c } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { cookie: mia } })).statusCode, 200, 'la actual sigue');
  const lista = (await app.inject({ method: 'GET', url: '/api/auth/sessions', headers: { cookie: mia } })).json() as { sesiones: { actual: boolean }[] };
  assert.deepEqual(lista.sesiones.map((s) => s.actual), [true]);
  await app.close();
});

test('I4: sin sesión no se cierra nada (la ruta va detrás de la puerta)', async () => {
  const app = await appConAuth();
  const r = await app.inject({ method: 'POST', url: '/api/auth/sessions/revoke-others' });
  assert.equal(r.statusCode, 401);
  await app.close();
});

test('I4: con Basic Auth no hay «la actual» que dejar: se niega y no cierra ninguna', async () => {
  const app = await appConAuth();
  const cookie = soloToken(String((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } })).headers['set-cookie']));
  const r = await app.inject({ method: 'POST', url: '/api/auth/sessions/revoke-others', headers: { authorization: basic() } });
  assert.equal(r.statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { cookie } })).statusCode, 200, 'la sesión sigue');
  await app.close();
});

test('I4: «cerrar las demás» no reescribe las sesiones ya caducadas ni las cuenta', async () => {
  const { getDb } = await import('../db.ts');
  const app = await appConAuth();
  const login = async () => soloToken(String((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } })).headers['set-cookie']));
  const cerrar = async (cookie: string) => (await app.inject({ method: 'POST', url: '/api/auth/sessions/revoke-others', headers: { cookie } })).json() as { cerradas: number };
  const mia = await login();
  await cerrar(mia); // las de los tests anteriores fuera: se cuenta desde aquí
  await login();
  await login();
  const ultima = () => getDb().prepare('SELECT id, revoked_at FROM sessions ORDER BY id DESC LIMIT 1').get() as { id: number; revoked_at: string | null };
  getDb().prepare("UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(ultima().id);
  assert.equal((await cerrar(mia)).cerradas, 1, 'solo la viva que enseñaba la lista');
  assert.equal(ultima().revoked_at, null, 'la caducada se queda como estaba');
  await app.close();
});

// ---------------------------------------------------------------------------
// Revisión de seguridad (24-dic)
// ---------------------------------------------------------------------------
test('límite por red: en Fly, las direcciones de un mismo /64 de IPv6 cuentan juntas, y las de otro no', async () => {
  const app = await appConAuth({ NODE_ENV: 'production' });
  const intento = async (ip: string) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'mal' }, headers: { 'fly-client-ip': ip } })).statusCode;
  const mismas = ['2001:db8:1:1::1', '2001:DB8:1:1::2', '2001:0db8:0001:0001:0000:0000:0000:0003', '2001:db8:1:1:aaaa:bbbb:cccc:dddd', '2001:db8:1:1::5'];
  const codigos = [];
  for (const ip of mismas) codigos.push(await intento(ip));
  assert.deepEqual(codigos, [401, 401, 401, 401, 429], 'a la quinta, bloqueada aunque cada intento venga de otra dirección');
  assert.equal(await intento('2001:db8:1:1::99'), 429);
  assert.equal(await intento('2001:db8:1:2::1'), 401, 'otro /64 no está bloqueado');
  await app.close();
});

test('límite por red: expande «::», pasa ::ffff:a.b.c.d a su IPv4 y no toca una IPv4; en el socket, igual', async () => {
  const { direccionDe } = await import('../auth.ts');
  const de = (fly: string, produccion = true) => direccionDe({ headers: { 'fly-client-ip': fly }, socket: { remoteAddress: '2001:db8:1:1::7' } } as never, produccion);
  for (const [ip, clave] of [
    ['2001:db8:1:1::7', '2001:db8:1:1::/64'],
    ['2001:db8::7', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['1:2:3:4:5:6:7:8', '1:2:3:4::/64'],
    ['1::4:5:6:7:8', '1:0:0:4::/64'],
    ['::ffff:203.0.113.9', '203.0.113.9'],
    ['::FFFF:cb00:7109', '203.0.113.9'],
    ['203.0.113.9', '203.0.113.9'],
    ['no-es-una-ip', 'no-es-una-ip'],
  ]) assert.equal(de(ip), clave, ip);
  assert.equal(de('203.0.113.9', false), '2001:db8:1:1::/64', 'fuera de producción cuenta el socket');
  assert.equal(de(''), '2001:db8:1:1::/64', 'sin la cabecera de Fly, también');
});

test('TOTP: un código abre una sola sesión; el siguiente vale; equivocarse de contraseña no lo gasta', async () => {
  const app = await appConAuth({ TOTP_SECRET: SECRETO });
  const login = (codigo: string, password = PASSWORD) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { password, codigo } });
  const t = Date.now();
  const codigo = totp(SECRETO, t);
  const malaClave = await login(codigo, 'no-es-esta-frase');
  assert.equal(malaClave.statusCode, 401);
  // Dos a la vez con el mismo código: entra una.
  const estados = (await Promise.all([login(codigo), login(codigo)])).map((r) => r.statusCode).sort();
  assert.deepEqual(estados, [200, 401]);
  const repetido = await login(codigo);
  assert.deepEqual([repetido.statusCode, repetido.json()], [401, malaClave.json()], 'la misma respuesta de siempre: no dice que el código era bueno (H3)');
  assert.equal((await login(totp(SECRETO, t + 30_000))).statusCode, 200, 'el código siguiente entra');
  assert.equal((await login(codigo)).statusCode, 401, 'y uno anterior al último aceptado, tampoco');
  await app.close();
});

test('TOTP por Basic Auth: el código vale para varias peticiones, porque cada una lo lleva (no hay sesión)', async () => {
  const app = await appConAuth({ TOTP_SECRET: SECRETO });
  const h = { authorization: basic(), 'x-totp-code': totp(SECRETO) };
  for (let i = 0; i < 3; i++) assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: h })).statusCode, 200, `petición ${i + 1}`);
  // Pero uno que ya abrió una sesión no vale tampoco aquí: se vio, y se gastó. El siguiente, sí.
  const t = Date.now();
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD, codigo: totp(SECRETO, t) } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { ...h, 'x-totp-code': totp(SECRETO, t) } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { ...h, 'x-totp-code': totp(SECRETO, t + 30_000) } })).statusCode, 200);
  await app.close();
});

test('TOTP: repetir un código gastado no cuenta para el bloqueo, sea cual sea la contraseña; con uno sin gastar, la mala cuenta', async () => {
  const app = await appConAuth({ TOTP_SECRET: SECRETO });
  const codigo = totp(SECRETO);
  const t = Date.now();
  const login = (password = PASSWORD, c = codigo) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { password, codigo: c } });
  assert.equal((await login()).statusCode, 200);
  // Un guion del dueño, o su segundo dispositivo, con el código que aún se ve.
  const guion = () => app.inject({ method: 'GET', url: '/api/health', headers: { authorization: basic(), 'x-totp-code': codigo } });
  for (let i = 0; i < 6; i++) assert.deepEqual([(await guion()).statusCode, (await login()).statusCode], [401, 401], `intento ${i + 1}`);
  // Con la mala, igual: si solo contara esta, el bloqueo diría cuál es la buena a quien vio el código.
  for (let i = 0; i < 6; i++) assert.equal((await login('no-es-esta-frase')).statusCode, 401);
  const siguiente = totp(SECRETO, t + 30_000);
  for (let i = 0; i < 4; i++) assert.equal((await login('no-es-esta-frase', siguiente)).statusCode, 401);
  assert.equal((await login('no-es-esta-frase', siguiente)).statusCode, 429, 'con un código que aún vale, se cuenta');
  await app.close();
});
