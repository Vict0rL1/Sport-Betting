// EL FALLO (24-dic): `GET /api/points?tour=loquesea` contestaba 503 «corre npm run update-data para traer
// datos de saque». Ningún dato lo arregla: ese circuito no existe, y es un 400.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { buildApp } = await import('../app.ts');
const { configAuth } = await import('../auth/mode.ts');
const { LimiteDeIntentos } = await import('../auth/rateLimit.ts');

test('/api/points: un circuito desconocido es un 400; uno conocido sin datos, un 503', async () => {
  const e = { NODE_ENV: 'test', AUTH_MODE: 'disabled' } as NodeJS.ProcessEnv;
  const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
  await app.ready();
  const malo = await app.inject({ url: '/api/points?p1=1&p2=2&tour=challenger' });
  assert.equal(malo.statusCode, 400, malo.body);
  assert.match(malo.json().error, /atp.*wta/);
  assert.equal((await app.inject({ url: '/api/points?p1=1&p2=2&tour=wta' })).statusCode, 503);
  await app.close();
});
