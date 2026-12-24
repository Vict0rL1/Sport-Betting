// El formulario ya puede registrar un cashout (24-dic); aquí, lo que manda contra el servidor de verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { buildApp } = await import('../app.ts');
const { configAuth } = await import('../auth/mode.ts');
const { LimiteDeIntentos } = await import('../auth/rateLimit.ts');

test('un cashout se guarda con lo devuelto, y corregirle las notas no cambia ni el importe ni el día en que se liquidó', async () => {
  const e: NodeJS.ProcessEnv = {};
  const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
  try {
    const apuesta = { sport: 'nhl', league: null, event: 'A vs B', market: 'moneyline', selection: 'A', odds: '2,10', stake: '10', placed_on: '2026-12-24', notes: null, model_prob: null, market_prob: null, match_key: null, tags: [], currency: 'EUR', snapshot_id: null, commence_time: null };
    const creada = (await app.inject({ method: 'POST', url: '/api/bets', payload: apuesta })).json() as { bet?: { id: number }; id?: number };
    const id = creada.bet?.id ?? creada.id!;
    const cambiar = async (cuerpo: object) => app.inject({ method: 'PATCH', url: `/api/bets/${id}`, payload: { ...apuesta, ...cuerpo } });
    const leer = async () => ((await app.inject({ url: '/api/bets' })).json() as { bets: Record<string, unknown>[] }).bets.find((b) => b.id === id)!;

    const sinImporte = await cambiar({ status: 'cashout', payout: null });
    assert.equal(sinImporte.statusCode, 400);
    assert.match(sinImporte.body, /cashout-sin-importe/);
    assert.equal((await leer()).status, 'pending');

    assert.equal((await cambiar({ status: 'cashout', payout: '7,5' })).statusCode, 200);
    const antes = await leer();
    assert.deepEqual([antes.status, antes.payout, antes.profit], ['cashout', 7.5, -2.5]);
    assert.ok(antes.settled_at);

    await new Promise((ok) => setTimeout(ok, 5));
    // Al editarla otra vez, el formulario vuelve a mandar el estado y el importe que había.
    assert.equal((await cambiar({ status: 'cashout', payout: String(antes.payout), notes: 'nota' })).statusCode, 200);
    const despues = await leer();
    assert.deepEqual([despues.notes, despues.payout, despues.settled_at], ['nota', 7.5, antes.settled_at]);
  } finally {
    await app.close();
  }
});
