// Revisión de seguridad (24-dic): un cuerpo JSON que no es un objeto («"x"», 5, true) daba un 500 en POST y
// PATCH /api/bets, porque `in` no vale con un texto ni con un número. Se trata como un objeto vacío.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { buildApp } = await import('../app.ts');
const { configAuth } = await import('../auth/mode.ts');
const { LimiteDeIntentos } = await import('../auth/rateLimit.ts');
const { createBet, getBet } = await import('../bets.ts');

const NO_OBJETOS = ['"x"', '5', 'true', 'null', '[]'];

test('POST y PATCH /api/bets: un cuerpo JSON que no es un objeto responde lo mismo que {}', async () => {
  const e = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
  const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
  const enviar = (method: 'POST' | 'PATCH', url: string, payload: string) => app.inject({ method, url, payload, headers: { 'content-type': 'application/json' } });
  try {
    const vacio = await enviar('POST', '/api/bets', '{}');
    assert.equal(vacio.statusCode, 400);
    const campos = (vacio.json() as { errors: { field: string }[] }).errors.map((x) => x.field);
    assert.deepEqual(campos, ['sport', 'event', 'market', 'selection', 'odds', 'stake']);
    for (const cuerpo of NO_OBJETOS) {
      const r = await enviar('POST', '/api/bets', cuerpo);
      assert.deepEqual([r.statusCode, r.json()], [400, vacio.json()], `POST ${cuerpo}`);
    }

    // En PATCH ningún campo es obligatorio: {} no cambia nada, y lo que no es un objeto, tampoco.
    const { id } = createBet({ sport: 'tennis', event: 'A - B', market: 'moneyline', selection: 'A', odds: 1.9, stake: 5 });
    const antes = getBet(id);
    for (const cuerpo of ['{}', ...NO_OBJETOS]) {
      const r = await enviar('PATCH', `/api/bets/${id}`, cuerpo);
      assert.equal(r.statusCode, 200, `PATCH ${cuerpo}: ${r.body}`);
      assert.deepEqual(getBet(id), antes, `PATCH ${cuerpo} no cambia la apuesta`);
    }
  } finally {
    await app.close();
  }
});
