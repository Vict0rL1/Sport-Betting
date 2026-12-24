// Notificaciones: sin variables nada sale y se dice qué falta; con Telegram y webhook
// simulados sale, queda en el registro, y un fallo no lanza.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net, { type AddressInfo } from 'node:net';
import { createECDH, randomBytes } from 'node:crypto';
import '../test/setup.ts';

const { canales, notificar, probarCanal, ultimosEnvios, configurarNotificaciones, guardarSuscripcionPush, borrarSuscripcionPush, EVENTOS } = await import('./index.ts');
const { fijarTiempoEnvio } = await import('./channels.ts');

test('sin variables: ningún canal configurado, notificar no envía, probar dice qué falta', async () => {
  configurarNotificaciones({ entorno: {} as NodeJS.ProcessEnv, fetch: async () => { throw new Error('no debería llamar'); } });
  const c = canales();
  assert.deepEqual(c.map((x) => x.nombre), ['telegram', 'webhook', 'email', 'webpush']);
  assert.ok(c.every((x) => !x.configurado));
  assert.deepEqual(c.find((x) => x.nombre === 'telegram')!.falta, ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);
  assert.deepEqual(await notificar('senal_valor', { titulo: 't', cuerpo: 'b' }), []);
  const p = await probarCanal('telegram');
  assert.equal(p.ok, false);
  assert.match(p.error ?? '', /faltan TELEGRAM_BOT_TOKEN/);
  assert.match((await probarCanal('otro')).error ?? '', /desconocido/);
  assert.ok(Object.keys(EVENTOS).length >= 7);
});

test('telegram y webhook simulados: formato correcto, registro con ok/error, un fallo no lanza', async () => {
  const llamadas: { url: string; body: unknown }[] = [];
  configurarNotificaciones({
    entorno: { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42', WEBHOOK_URL: 'https://hooks.example/x' } as NodeJS.ProcessEnv,
    fetch: async (url, init) => {
      llamadas.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      if (String(url).includes('hooks.example')) return new Response('bad', { status: 500 });
      return new Response('{"ok":true}', { status: 200 });
    },
  });
  const r = await notificar('papel_apostada', { titulo: 'Apuesta de papel', cuerpo: 'Arsenal 2.10 · 12 €', url: '/?tab=football' });
  assert.deepEqual(r.map((x) => [x.canal, x.ok]), [['telegram', true], ['webhook', false]]);
  assert.match(r[1].error ?? '', /HTTP 500/);
  assert.equal(llamadas[0].url, 'https://api.telegram.org/bottok/sendMessage');
  assert.deepEqual((llamadas[0].body as { chat_id: string }).chat_id, '42');
  assert.equal((llamadas[0].body as { text: string }).text, 'Apuesta de papel\nArsenal 2.10 · 12 €');
  assert.match((llamadas[1].body as { content: string }).content, /\*\*Apuesta de papel\*\*/);
  const log = ultimosEnvios(5);
  assert.equal(log.length, 2);
  assert.deepEqual(log.map((l) => [l.channel, l.ok]), [['webhook', 0], ['telegram', 1]]);
  assert.equal(log[1].event_type, 'papel_apostada');
  // fetch que explota: tampoco lanza.
  configurarNotificaciones({ fetch: async () => { throw new Error('ECONNRESET'); } });
  const r2 = await notificar('trabajo_fallido', { titulo: 'x', cuerpo: 'y' });
  assert.ok(r2.every((x) => !x.ok && /ECONNRESET/.test(x.error ?? '')));
});

test('suscripciones Web Push: se guardan con sus claves, se reemplazan y se borran', () => {
  assert.deepEqual(guardarSuscripcionPush('https://push.example/1', { p256dh: 'a', auth: 'b' }), { guardada: true });
  assert.deepEqual(guardarSuscripcionPush('https://push.example/1', { p256dh: 'a2', auth: 'b2' }), { guardada: true });
  assert.deepEqual(guardarSuscripcionPush('', { p256dh: 'a', auth: 'b' }), { guardada: false });
  assert.equal(borrarSuscripcionPush('https://push.example/1'), 1);
  assert.equal(borrarSuscripcionPush('https://push.example/1'), 0);
});

// Revisión de seguridad (24-dic): con parse_mode «Markdown», Telegram rechaza (400) un texto con un «_», un
// «*» o un «`» sin pareja, que es lo normal en el error de un trabajo fallido; el aviso no llegaba.
test('telegram: texto plano, sin parse_mode; un error con un guion bajo suelto sale tal cual', async () => {
  let cuerpo: Record<string, unknown> = {};
  configurarNotificaciones({
    entorno: { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42' } as NodeJS.ProcessEnv,
    fetch: async (_url, init) => {
      cuerpo = JSON.parse(String(init?.body));
      return new Response('{"ok":true}', { status: 200 });
    },
  });
  await notificar('trabajo_fallido', { titulo: 'Trabajo de datos fallido: nhl', cuerpo: 'no such table: nhl_games' });
  assert.equal(cuerpo.text, 'Trabajo de datos fallido: nhl\nno such table: nhl_games');
  assert.equal('parse_mode' in cuerpo, false, 'sin formato que pueda romperse');
});

// ---------------------------------------------------------------------------
// Un receptor que acepta la conexión y no contesta no retiene a los demás canales (24-dic)
// ---------------------------------------------------------------------------
/** Falla si `p` no acaba a tiempo: sin el límite, el envío no terminaría nunca. */
async function enPlazo<T>(p: Promise<T>, ms = 3_000): Promise<T> {
  let reloj: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, no) => (reloj = setTimeout(() => no(new Error(`sigue esperando a los ${ms} ms`)), ms)))]);
  } finally {
    clearTimeout(reloj);
  }
}

test('telegram y webhook: si no contestan se cortan, cada uno con su límite, y queda anotado', async () => {
  fijarTiempoEnvio(50);
  const pedidos: string[] = [];
  configurarNotificaciones({
    entorno: { TELEGRAM_BOT_TOKEN: 'tok', TELEGRAM_CHAT_ID: '42', WEBHOOK_URL: 'https://hooks.example/x' } as NodeJS.ProcessEnv,
    fetch: (url, init) => {
      pedidos.push(new URL(String(url)).hostname);
      return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal!.reason as Error)));
    },
  });
  try {
    const r = await enPlazo(notificar('trabajo_fallido', { titulo: 'x', cuerpo: 'y' }));
    assert.deepEqual(r.map((x) => [x.canal, x.ok]), [['telegram', false], ['webhook', false]]);
    assert.deepEqual(pedidos, ['api.telegram.org', 'hooks.example'], 'el segundo canal se intenta aunque el primero no conteste');
    assert.ok(r.every((x) => /timeout/i.test(x.error ?? '')), JSON.stringify(r));
  } finally {
    fijarTiempoEnvio(null);
  }
});

test('web push: un servicio que acepta la conexión y no habla se corta al llegar al límite, y la conexión se cierra', async () => {
  const { default: wp } = await import('web-push');
  const vapid = wp.generateVAPIDKeys();
  const navegador = createECDH('prime256v1');
  navegador.generateKeys();
  // En esta máquina y sin salir a la red: acepta la conexión y no dice nada.
  const conexiones: net.Socket[] = [];
  const mudo = net.createServer((s) => void conexiones.push(s.on('error', () => undefined).resume()));
  await new Promise<void>((ok) => mudo.listen(0, '127.0.0.1', ok));
  const endpoint = `https://127.0.0.1:${(mudo.address() as AddressInfo).port}/x`;
  guardarSuscripcionPush(endpoint, { p256dh: navegador.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') });
  configurarNotificaciones({ entorno: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: 'mailto:test@example.invalid' } as NodeJS.ProcessEnv });
  fijarTiempoEnvio(1_000);
  try {
    const r = await enPlazo(notificar('trabajo_fallido', { titulo: 'x', cuerpo: 'y' }));
    assert.deepEqual(r.map((x) => [x.canal, x.ok]), [['webpush', false]]);
    assert.equal(conexiones.length, 1, 'llegó a conectar');
    // Dejar de esperar no basta: una conexión abierta mantendría vivo a un guion que ya ha fallado. (Con el
    // `timeout` de web-push se cerraba al doble del límite.)
    if (!conexiones[0].closed) await enPlazo(new Promise((ok) => conexiones[0].once('close', ok)), 500);
  } finally {
    fijarTiempoEnvio(null);
    borrarSuscripcionPush(endpoint);
    for (const s of conexiones) s.destroy();
    mudo.close();
  }
});

for (const [caso, saludo] of [['no dice nada', ''], ['saluda y calla', '220 prueba ESMTP\r\n']] as const) {
  test(`correo: un servidor que ${caso} se corta al llegar al límite, y la conexión se cierra`, async () => {
    const conexiones: net.Socket[] = [];
    const mudo = net.createServer((s) => {
      conexiones.push(s.on('error', () => undefined).resume());
      if (saludo) s.write(saludo);
    });
    await new Promise<void>((ok) => mudo.listen(0, '127.0.0.1', ok));
    configurarNotificaciones({ entorno: { SMTP_HOST: '127.0.0.1', SMTP_PORT: String((mudo.address() as AddressInfo).port), SMTP_TLS: 'off', SMTP_FROM: 'a@example.invalid', SMTP_TO: 'b@example.invalid' } as NodeJS.ProcessEnv });
    fijarTiempoEnvio(500);
    try {
      const r = await enPlazo(notificar('trabajo_fallido', { titulo: 'x', cuerpo: 'y' }));
      assert.deepEqual(r.map((x) => [x.canal, x.ok]), [['email', false]]);
      assert.equal(conexiones.length, 1, 'llegó a conectar');
      // Una conexión abierta mantendría vivo a un guion que ya ha fallado.
      if (!conexiones[0].closed) await enPlazo(new Promise((ok) => conexiones[0].once('close', ok)), 500);
    } finally {
      fijarTiempoEnvio(null);
      for (const s of conexiones) s.destroy();
      mudo.close();
    }
  });
}

test('correo: lo que se da por no enviado no se entrega después (si no, cada reintento es otro correo)', async () => {
  // Contesta bien, pero despacio: cada respuesta tarda, y el envío entero pasa del límite.
  let entregados = 0;
  const lento = net.createServer((s) => {
    let datos = false;
    const di = (t: string) => setTimeout(() => s.writable && s.write(t), 120);
    s.on('error', () => undefined);
    di('220 lento ESMTP\r\n');
    s.on('data', (d) => {
      const t = String(d);
      if (datos) {
        if (t.endsWith('\r\n.\r\n')) { entregados++; datos = false; di('250 ok\r\n'); }
        return;
      }
      if (/^DATA/i.test(t)) { datos = true; di('354 venga\r\n'); } else if (/^QUIT/i.test(t)) s.end('221 adios\r\n'); else di('250 ok\r\n');
    });
  });
  await new Promise<void>((ok) => lento.listen(0, '127.0.0.1', ok));
  configurarNotificaciones({ entorno: { SMTP_HOST: '127.0.0.1', SMTP_PORT: String((lento.address() as AddressInfo).port), SMTP_TLS: 'off', SMTP_FROM: 'a@example.invalid', SMTP_TO: 'b@example.invalid' } as NodeJS.ProcessEnv });
  try {
    fijarTiempoEnvio(300);
    assert.deepEqual((await notificar('trabajo_fallido', { titulo: 'x', cuerpo: 'y' })).map((x) => [x.canal, x.ok]), [['email', false]]);
    await new Promise((ok) => setTimeout(ok, 1_000));
    assert.equal(entregados, 0);
    fijarTiempoEnvio(5_000);
    assert.deepEqual((await notificar('trabajo_fallido', { titulo: 'x2', cuerpo: 'y' })).map((x) => [x.canal, x.ok]), [['email', true]], 'con tiempo, llega');
    assert.equal(entregados, 1);
  } finally {
    fijarTiempoEnvio(null);
    lento.close();
  }
});
