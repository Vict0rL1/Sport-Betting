// El freno de presupuesto: lo que la investigación del 6-dic encontró y la clase de gasto «uso».
//
// `npm run odds` (manual) se salta el freno de ritmo mensual; el ciclo automático no. Estos tests
// fijan dos cosas: que una lectura del cupo de OTRO mes no frena (el plan ya se renovó; con el fondo
// frenado solo el listado gratuito relee el cupo, y si no trajera las cabeceras la lectura vieja no se
// corregiría sola), y que abrir la app (`'uso'`) se salta el ritmo pero respeta la reserva y sus topes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './test/setup.ts';

const { setMeta } = await import('./db.ts');
const { canSpend, withinMonthlyPace, gastoUsoHoy, topeUsoDia } = await import('./oddsQuota.ts');

function cupo({ used, remaining, plan, checkedAt }: { used: number; remaining: number; plan: number; checkedAt: string }) {
  setMeta('odds:requestsUsed', String(used));
  setMeta('odds:requestsRemaining', String(remaining));
  setMeta('odds:planTotal', String(plan));
  setMeta('odds:quotaCheckedAt', checkedAt);
}

test('una lectura del cupo de este mes por delante del ritmo frena el fondo (el freno sigue existiendo)', () => {
  const ahora = new Date(2026, 11, 6, 12, 0); // 6-dic: el ritmo deja 20.000 × 0,6 × 6/31 ≈ 2.323
  cupo({ used: 9000, remaining: 11000, plan: 20000, checkedAt: new Date(2026, 11, 6, 11, 0).toISOString() });
  const r = withinMonthlyPace(29, ahora);
  assert.equal(r.ok, false);
  assert.equal(canSpend(29, false, ahora).ok, false, 'el fondo se frena');
});

test('una lectura de NOVIEMBRE no frena diciembre (si el listado no trajera el cupo, no se corregiría sola)', () => {
  const ahora = new Date(Date.UTC(2026, 11, 3, 12, 0));
  cupo({ used: 15000, remaining: 5000, plan: 20000, checkedAt: new Date(Date.UTC(2026, 10, 29, 20, 0)).toISOString() });
  assert.deepEqual(withinMonthlyPace(29, ahora), { ok: true }, 'la lectura es de otro mes: no se sabe lo gastado este mes');
});

test('«uso» (abrir la app) se salta el ritmo mensual pero no la reserva', () => {
  const ahora = new Date(2026, 11, 6, 12, 0);
  cupo({ used: 9000, remaining: 11000, plan: 20000, checkedAt: new Date(2026, 11, 6, 11, 0).toISOString() });
  assert.equal(canSpend(29, 'uso', ahora).ok, true, 'el ritmo no frena lo que pide quien está mirando');
  cupo({ used: 19620, remaining: 380, plan: 20000, checkedAt: new Date(2026, 11, 6, 11, 0).toISOString() });
  const r = canSpend(29, 'uso', ahora);
  assert.equal(r.ok, false, 'la reserva (400 de 20.000) se guarda para ↻ y npm run odds');
  assert.equal(canSpend(29, true, ahora).ok, true, 'el manual sí puede entrar en la reserva');
});

test('«uso» tiene un tope diario de créditos: lo que se autoriza se apunta y al pasarlo se frena', () => {
  const ahora = new Date(2026, 11, 7, 10, 0);
  cupo({ used: 100, remaining: 19900, plan: 20000, checkedAt: ahora.toISOString() });
  const tope = topeUsoDia();
  assert.equal(tope, 200, 'por defecto, el 1 % del plan al día');
  assert.equal(gastoUsoHoy(ahora), 0);
  let autorizadas = 0;
  for (let i = 0; i < 300; i++) if (canSpend(1, 'uso', ahora).ok) autorizadas++;
  assert.equal(autorizadas, 200, 'ni una petición por encima del tope');
  assert.equal(gastoUsoHoy(ahora), 200);
  const r = canSpend(1, 'uso', ahora);
  assert.equal(r.ok, false);
  assert.match((r as { reason: string }).reason, /tope diario/);
  // Al día siguiente vuelve a empezar.
  const manana = new Date(2026, 11, 8, 10, 0);
  assert.equal(gastoUsoHoy(manana), 0);
  assert.equal(canSpend(1, 'uso', manana).ok, true);
  // El fondo y el manual no cuentan en ese tope.
  assert.equal(canSpend(1, true, ahora).ok, true);
});

// ---------------------------------------------------------------------------
// Revisión de quant-reviewer (6-dic)
// ---------------------------------------------------------------------------
const { OddsBudgetSkip, assertCanSpend, gastoUsoMes, topeUsoMes } = await import('./oddsQuota.ts');
const mes = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

test('Q2 · lo gastado «al usar» va APARTE: no empuja al fondo ni al cierre por encima de la línea', () => {
  const ahora = new Date(2026, 11, 6, 20, 30); // línea del día 6: 20.000 × 0,6 × 6/31 ≈ 2.323
  cupo({ used: 2300, remaining: 17700, plan: 20000, checkedAt: ahora.toISOString() });
  setMeta('odds:usoDia', JSON.stringify({ dia: '2026-12-06', creditos: 0 }));
  setMeta('odds:usoMes', JSON.stringify({ mes: mes(ahora), creditos: 0 }));
  assert.equal(canSpend(29, 'uso', ahora).ok, true);
  // El proveedor ya cuenta esos 29 en `used`; el fondo no tiene que pagarlos.
  cupo({ used: 2329, remaining: 17671, plan: 20000, checkedAt: ahora.toISOString() });
  assert.equal(gastoUsoMes(ahora), 29);
  assert.equal(canSpend(1, false, ahora).ok, true, 'el cierre de las 20:30 no se frena por lo que gastó una visita');
});

test('Q3 · el plan pequeño: «al usar» tiene techo al mes (plan − 60 % del fondo − reserva)', () => {
  const ahora = new Date(2026, 11, 20, 9, 0);
  cupo({ used: 300, remaining: 200, plan: 500, checkedAt: ahora.toISOString() });
  assert.equal(topeUsoMes(), 175, '500 − 60 % − la reserva de verdad (25, su mínimo)');
  setMeta('odds:usoDia', JSON.stringify({ dia: '2026-12-20', creditos: 0 }));
  setMeta('odds:usoMes', JSON.stringify({ mes: mes(ahora), creditos: 165 }));
  assert.equal(canSpend(10, 'uso', ahora).ok, true);
  const r = canSpend(1, 'uso', ahora);
  assert.equal(r.ok, false, 'llegado el techo del mes, «al usar» se frena aunque quede tope del día');
  assert.match((r as { reason: string }).reason, /del mes/);
});

test('Q5 · la reserva tampoco se fía de una lectura de otro mes', () => {
  const ahora = new Date(Date.UTC(2026, 11, 3, 12, 0));
  cupo({ used: 19700, remaining: 300, plan: 20000, checkedAt: new Date(Date.UTC(2026, 10, 29, 20, 0)).toISOString() });
  setMeta('odds:usoMes', JSON.stringify({ mes: '2026-11', creditos: 0 }));
  assert.equal(canSpend(29, false, ahora).ok, true, 'los 300 que quedaban eran de noviembre');
  assert.equal(canSpend(29, 'uso', ahora).ok, true);
});

test('Q8 · cada freno dice cuál es: ritmo, reserva o tope de «uso»', () => {
  const ahora = new Date();
  cupo({ used: 19590, remaining: 410, plan: 20000, checkedAt: ahora.toISOString() });
  setMeta('odds:usoDia', 'null');
  setMeta('odds:usoMes', 'null');
  const freno = (credits: number, modo: false | 'uso') => {
    try {
      assertCanSpend(credits, modo);
      return null;
    } catch (e) {
      return e instanceof OddsBudgetSkip ? e.freno : 'otro';
    }
  };
  assert.equal(freno(1, false), 'ritmo');
  assert.equal(freno(20, 'uso'), 'reserva', '410 − 20 < 400 de reserva');
  cupo({ used: 100, remaining: 19900, plan: 20000, checkedAt: ahora.toISOString() });
  setMeta('odds:usoDia', JSON.stringify({ dia: `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`, creditos: 200 }));
  assert.equal(freno(1, 'uso'), 'tope_uso');
});

test('Q2b · si el plan se renueva a mitad de mes (el `used` del proveedor baja), lo de «al usar» vuelve a cero', async () => {
  const { recordQuota } = await import('./oddsQuota.ts');
  const ahora = new Date();
  cupo({ used: 12000, remaining: 8000, plan: 20000, checkedAt: ahora.toISOString() });
  setMeta('odds:usoMes', JSON.stringify({ mes: mes(ahora), creditos: 2800 }));
  recordQuota(new Response('[]', { headers: { 'x-requests-used': '12010', 'x-requests-remaining': '7990' } }));
  assert.equal(gastoUsoMes(ahora), 2800, 'sigue subiendo: el mismo periodo');
  // Respuestas que llegan desordenadas (el cierre, ↻ en otra pestaña, npm run odds): bajar un poco no es renovar.
  recordQuota(new Response('[]', { headers: { 'x-requests-used': '12004', 'x-requests-remaining': '7996' } }));
  assert.equal(gastoUsoMes(ahora), 2800, 'un orden distinto de llegada no es una renovación (advisor, 6-dic)');
  recordQuota(new Response('[]', { headers: { 'x-requests-used': '30', 'x-requests-remaining': '19970' } }));
  assert.equal(gastoUsoMes(ahora), 0, 'el proveedor renovó: lo gastado antes no es de este periodo');
});

test('la renovación detectada con el libro mayor ocupado por otro proceso no tira una respuesta ya pagada (data-guardian, 6-dic)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { ficherosDe } = await import('./db/layout.ts');
  const { getMeta } = await import('./db.ts');
  const { requestOdds } = await import('./oddsApi.ts');
  const { simularFetch } = await import('./test/setup.ts');
  cupo({ used: 15000, remaining: 5000, plan: 20000, checkedAt: new Date().toISOString() });
  simularFetch(() => new Response('[]', { status: 200, headers: { 'x-requests-used': '3', 'x-requests-remaining': '19997' } }));
  const mayor = ficherosDe().ledger;
  assert.ok(mayor, 'los tests corren con la disposición partida (split)');
  const otra = new DatabaseSync(mayor);
  otra.exec('BEGIN IMMEDIATE');
  try {
    const r = await requestOdds('soccer_epl', { manual: true });
    assert.deepEqual(r.events, [], 'la respuesta llega a quien la pidió');
    assert.equal(getMeta('odds:requestsUsed'), '3', 'y el cupo se anota igual');
  } finally {
    otra.exec('ROLLBACK');
    otra.close();
  }
});
