// Revisión del 24 de diciembre: al fallar un cambio en una apuesta, el motivo del servidor ({ error })
// se tiraba y solo quedaba «HTTP 404»: la fila no tenía qué enseñar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BetRequestError, deleteBet, patchBet } from './bets.ts';

async function conRespuesta(r: Response, hacer: () => Promise<unknown>): Promise<Error> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => r) as typeof fetch;
  try {
    await hacer();
  } catch (e) {
    return e as Error;
  } finally {
    globalThis.fetch = real;
  }
  throw new Error('tenía que fallar');
}

test('24-dic: un fallo del servidor conserva su texto; sin él, el código HTTP', async () => {
  const borrar = () => deleteBet(7);
  assert.equal((await conRespuesta(new Response('{"error":"no existe esa apuesta"}', { status: 404 }), borrar)).message, 'no existe esa apuesta');
  assert.equal((await conRespuesta(new Response('{"error":"Error interno del servidor"}', { status: 500 }), borrar)).message, 'Error interno del servidor');
  assert.equal((await conRespuesta(new Response('<h1>Bad gateway</h1>', { status: 502 }), borrar)).message, 'HTTP 502');
});

test('24-dic: los errores por campo siguen llegando por campo', async () => {
  const errors = [{ field: 'odds', message: 'La cuota tiene que ser un número.', code: 'apuesta.cuota-no-numero' }];
  const e = await conRespuesta(new Response(JSON.stringify({ errors }), { status: 400 }), () => patchBet(7, { status: 'won' }));
  assert.ok(e instanceof BetRequestError);
  assert.deepEqual(e.errors, errors);
});
