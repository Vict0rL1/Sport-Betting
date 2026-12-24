// El programador de cuotas (investigación del 6-dic): seis escenarios con reloj SIMULADO y The Odds
// API simulada, contando las llamadas al proveedor en el fetch falso. Ninguno espera horas de verdad:
// «24 horas» aquí es mover un reloj de mentira, y así se dice en el informe.
//
// Los deportes de prueba piden de verdad por `requestOdds` (freno de presupuesto, reserva, cabeceras
// del cupo y clasificación de fallos incluidos) y guardan lo que contestó cada clave como las ingestas.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../test/setup.ts';

const { getDb, setMeta } = await import('../db.ts');
const { LEDGER_SCHEMA } = await import('../db/layout.ts');
const { requestOdds, outcomeOk, outcomeError } = await import('../oddsApi.ts');
const { OddsBudgetSkip, olvidarListaDeportes } = await import('../oddsQuota.ts');
const { recordKeyOutcomes } = await import('../oddsReason.ts');
const { crearProgramador, leerEstado, REINTENTOS_MAX } = await import('./programador.ts');
type DefDeporte = import('./programador.ts').DefDeporte;
type ModoGasto = import('../oddsQuota.ts').ModoGasto;

const MIN = 60_000;
const H = 60 * MIN;

// ---------------------------------------------------------------------------
// El proveedor simulado
// ---------------------------------------------------------------------------
type Respuesta = 'precio' | 'vacio' | 'sin_red' | '500' | '401';
let respuesta: Record<string, Respuesta> = {};
/** Llamadas a /odds por clave: lo que gasta créditos. */
let llamadas: Record<string, number> = {};
/** Si está, cada /odds espera a que se resuelva (para solapar peticiones a propósito). */
let puerta: Promise<void> | null = null;
// 100 y no 1.000: el día 1 del mes la línea del ritmo son 387 de 20.000, y con 1.000 todo esto fallaba los
// días 1 y 2 de cada mes (24-dic, con el reloj adelantado al 1 de enero).
let cupo = { used: 100, remaining: 19900 };

function cabeceras() {
  return { 'x-requests-remaining': String(cupo.remaining), 'x-requests-used': String(cupo.used), 'content-type': 'application/json' };
}
const kickoff = () => new Date(Date.now() + 2 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
function evento(clave: string) {
  return {
    id: `${clave}-1`,
    sport_key: clave,
    commence_time: kickoff(),
    home_team: 'Local',
    away_team: 'Visitante',
    bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Local', price: 1.8 }, { name: 'Visitante', price: 2.1 }] }] }],
  };
}

function instalarProveedor() {
  simularFetch(async (url) => {
    const clave = /\/sports\/([^/?]+)\/odds/.exec(url)?.[1];
    if (!clave) throw new Error(`petición inesperada: ${url}`);
    llamadas[clave] = (llamadas[clave] ?? 0) + 1;
    if (puerta) await puerta;
    const r = respuesta[clave] ?? 'precio';
    if (r === 'sin_red') throw new TypeError('fetch failed');
    if (r === '500') return new Response('{"message":"boom"}', { status: 500, headers: cabeceras() });
    if (r === '401') return new Response('{"message":"API key is not valid","error_code":"INVALID_KEY"}', { status: 401, headers: cabeceras() });
    cupo = { used: cupo.used + 1, remaining: cupo.remaining - 1 };
    return new Response(JSON.stringify(r === 'vacio' ? [] : [evento(clave)]), { status: 200, headers: cabeceras() });
  });
}

/** Un deporte de prueba: pide una clave y guarda su resultado como las ingestas de verdad. */
function deporte(sport: DefDeporte['sport'], prefijo: DefDeporte['prefijo'], clave: string): DefDeporte {
  return {
    sport,
    prefijo,
    hayDatos: () => true,
    refrescar: async (modo: ModoGasto) => {
      try {
        const r = await requestOdds(clave, { manual: modo });
        recordKeyOutcomes(prefijo, [outcomeOk(clave, r)]);
        return r.events.length;
      } catch (e) {
        recordKeyOutcomes(prefijo, [outcomeError(clave, e, e instanceof OddsBudgetSkip)]);
        return 0;
      }
    },
  };
}
const NHL = deporte('nhl', 'nhl_', 'icehockey_nhl');
const UFC = deporte('ufc', 'ufc_', 'mma_mixed_martial_arts');
const DEPORTES = [NHL, UFC];
const total = () => Object.values(llamadas).reduce((a, b) => a + b, 0);

// ---------------------------------------------------------------------------
// Reloj simulado
// ---------------------------------------------------------------------------
let t = Date.now();
const reloj = () => new Date(t);
const avanzar = (ms: number) => {
  t += ms;
};

function programador(over: Partial<Parameters<typeof crearProgramador>[0]> = {}) {
  const p = crearProgramador({ deportes: DEPORTES, ahora: reloj, usoMin: () => 60, clave: () => true, intervaloFondoMin: () => 120, ...over });
  return p;
}

beforeEach(() => {
  getDb().prepare("DELETE FROM meta WHERE key LIKE 'cuotas:%' OR key LIKE '%odds_%' OR key LIKE 'odds:%'").run();
  getDb().prepare(`DELETE FROM ${LEDGER_SCHEMA === 'main' ? '' : `${LEDGER_SCHEMA}.`}settings WHERE key LIKE 'programador-cuotas:%' OR key LIKE 'odds:uso%'`).run();
  olvidarListaDeportes();
  respuesta = {};
  llamadas = {};
  puerta = null;
  cupo = { used: 100, remaining: 19900 };
  setMeta('odds:requestsUsed', String(cupo.used));
  setMeta('odds:requestsRemaining', String(cupo.remaining));
  setMeta('odds:planTotal', '20000');
  setMeta('odds:quotaCheckedAt', new Date().toISOString());
  t = Date.now();
  instalarProveedor();
});

/** Pone el cupo por delante de la línea del ritmo mensual: el fondo se frena (pasa de verdad). */
function fondoFrenado() {
  cupo = { used: 15000, remaining: 5000 };
  setMeta('odds:requestsUsed', '15000');
  setMeta('odds:requestsRemaining', '5000');
  setMeta('odds:quotaCheckedAt', new Date().toISOString());
}

// ---------------------------------------------------------------------------
// 1. Arranque normal
// ---------------------------------------------------------------------------
test('1 · arranque normal: un ciclo pide cada deporte una vez; otro tic enseguida no pide nada', async () => {
  const p = programador();
  await p.tic();
  assert.deepEqual(llamadas, { icehockey_nhl: 1, mma_mixed_martial_arts: 1 });
  assert.equal(leerEstado(NHL).resultado, 'con_cuotas');
  assert.ok(leerEstado(NHL).ultimaConCuotas);
  avanzar(1 * MIN);
  await p.tic();
  assert.equal(total(), 2, 'el ciclo no se repite antes de su intervalo');
  // Abrir la app con todo fresco no gasta.
  assert.deepEqual(p.alDia(), []);
  await p.esperar();
  assert.equal(total(), 2);
});

// ---------------------------------------------------------------------------
// 2. Vuelta tras más de 24 horas (simulado)
// ---------------------------------------------------------------------------
test('2 · vuelta tras 25 h (reloj simulado, sin tics en medio, como un Mac dormido): el primer tic pide de nuevo', async () => {
  const p = programador();
  await p.tic();
  assert.equal(total(), 2);
  avanzar(25 * H); // ningún tic entre medias: el temporizador estaba parado
  await p.tic();
  assert.equal(total(), 4, 'se mira el reloj de pared, no cuánto tiempo estuvo despierto el proceso');
  assert.deepEqual(p.alDia(), [], 'recién renovadas: abrir la app ya no pide otra vez');
});

test('2b · EL FALLO: el fondo frenado por el ritmo mensual durante 24 h; al abrir la app se renuevan solas, una vez por deporte', async () => {
  const p = programador();
  await p.tic(); // con cupo sano: cuotas reales
  assert.equal(total(), 2);
  fondoFrenado();
  avanzar(25 * H);
  await p.tic(); // el ciclo de fondo se frena: no llega a preguntar
  assert.equal(total(), 2, 'frenado: ni una llamada');
  assert.equal(leerEstado(NHL).resultado, 'frenado');
  // Antes de este cambio, aquí hacía falta `npm run odds`. Ahora basta con abrir la app.
  const iniciados = p.alDia();
  assert.deepEqual(iniciados.sort(), ['nhl', 'ufc']);
  await p.esperar();
  assert.deepEqual(llamadas, { icehockey_nhl: 2, mma_mixed_martial_arts: 2 }, 'una llamada por deporte, ni una más');
  assert.equal(leerEstado(NHL).resultado, 'con_cuotas');
  // Volver a la pestaña enseguida no gasta.
  assert.deepEqual(p.alDia(), []);
});

// ---------------------------------------------------------------------------
// 3. Reinicio del servidor
// ---------------------------------------------------------------------------
test('3 · reinicio con la caché caducada: el proceso nuevo pide al arrancar; con la caché fresca no gasta', async () => {
  await programador().tic();
  assert.equal(total(), 2);
  // launchd relanza a los 30 s (un fallo, un reinicio): el estado está en la base, no en memoria.
  avanzar(30_000);
  await programador().tic();
  assert.equal(total(), 2, 'un bucle de reinicios no gasta un ciclo por reinicio');
  avanzar(13 * H);
  await programador().tic();
  assert.equal(total(), 4, 'con la caché caducada, el proceso nuevo pide');
});

// ---------------------------------------------------------------------------
// 4. Fallo temporal y recuperación
// ---------------------------------------------------------------------------
test('4 · sin red al despertar y recuperación: reintentos a 2, 4 y 8 min sin esperar al siguiente ciclo', async () => {
  const p = programador({ deportes: [NHL] });
  respuesta.icehockey_nhl = 'sin_red';
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 1);
  let e = leerEstado(NHL);
  assert.equal(e.resultado, 'error_transitorio');
  assert.equal(e.causa, 'sin_red');
  assert.equal(e.fallosSeguidos, 1);
  assert.equal(new Date(e.proximoReintento!).getTime() - t, 2 * MIN);
  avanzar(1 * MIN);
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 1, 'antes de tiempo no reintenta');
  avanzar(1 * MIN);
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 2, 'a los 2 min, el primer reintento');
  e = leerEstado(NHL);
  assert.equal(new Date(e.proximoReintento!).getTime() - t, 4 * MIN, 'el segundo espera el doble');
  respuesta.icehockey_nhl = 'precio'; // vuelve la red
  avanzar(4 * MIN);
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 3);
  e = leerEstado(NHL);
  assert.equal(e.resultado, 'con_cuotas');
  assert.equal(e.fallosSeguidos, 0);
  assert.equal(e.proximoReintento, null);
});

test('4b · el proveedor da 500 y luego vuelve; abrir la app durante la espera no se salta la espera', async () => {
  const p = programador({ deportes: [NHL] });
  respuesta.icehockey_nhl = '500';
  await p.tic();
  assert.equal(leerEstado(NHL).resultado, 'error_transitorio');
  assert.deepEqual(p.alDia(), [], 'mientras toca esperar, abrir la app no repite la petición');
  respuesta.icehockey_nhl = 'precio';
  avanzar(2 * MIN);
  await p.tic();
  assert.equal(leerEstado(NHL).resultado, 'con_cuotas');
  assert.equal(llamadas.icehockey_nhl, 2);
});

test(`4c · los reintentos se acaban (${5}) pero el ciclo normal sigue: un error temporal no apaga las actualizaciones`, async () => {
  assert.equal(REINTENTOS_MAX, 5);
  const p = programador({ deportes: [NHL], intervaloFondoMin: () => 120 });
  respuesta.icehockey_nhl = 'sin_red';
  await p.tic();
  for (let i = 0; i < 12; i++) {
    avanzar(10 * MIN);
    await p.tic();
  }
  // 1 del ciclo + 5 reintentos dentro de las dos horas; el ciclo de los 120 min, uno más.
  assert.equal(llamadas.icehockey_nhl, 1 + REINTENTOS_MAX + 1);
  respuesta.icehockey_nhl = 'precio';
  avanzar(120 * MIN);
  await p.tic();
  assert.equal(leerEstado(NHL).resultado, 'con_cuotas', 'el ciclo siguiente lo arregla solo');
});

// ---------------------------------------------------------------------------
// 5. Ausencia legítima de mercados
// ---------------------------------------------------------------------------
test('5 · sin mercado: el proveedor contesta vacío → «sin mercado», sin reintentos ni repeticiones al abrir', async () => {
  const p = programador({ deportes: [UFC] });
  respuesta.mma_mixed_martial_arts = 'vacio';
  await p.tic();
  const e = leerEstado(UFC);
  assert.equal(e.resultado, 'sin_mercado');
  assert.ok(e.ultimaRespuesta, 'el proveedor contestó: eso es una respuesta, no un fallo');
  assert.equal(e.ultimaConCuotas, null);
  assert.equal(e.proximoReintento, null);
  for (let i = 0; i < 5; i++) {
    avanzar(5 * MIN);
    await p.tic();
    p.alDia();
    await p.esperar();
  }
  assert.equal(llamadas.mma_mixed_martial_arts, 1, 'ni reintentos ni peticiones al abrir antes de una hora');
});

// ---------------------------------------------------------------------------
// 6. Varias peticiones a la vez
// ---------------------------------------------------------------------------
test('6 · pestañas, botón ↻ y ciclo a la vez: una sola llamada al proveedor por deporte', async () => {
  const p = programador();
  await p.tic();
  assert.equal(total(), 2);
  avanzar(3 * H);
  let abrir!: () => void;
  puerta = new Promise((r) => (abrir = r));
  const cosas: Promise<unknown>[] = [];
  for (let i = 0; i < 5; i++) {
    p.alDia(); // cinco pestañas que vuelven a la vez
  }
  cosas.push(p.refrescar('nhl', 'manual'), p.refrescar('nhl', 'manual'), p.refrescar('ufc', 'manual'));
  cosas.push(p.tic(), p.tic());
  await new Promise((r) => setTimeout(r, 20));
  abrir();
  await Promise.all(cosas);
  await p.esperar();
  assert.deepEqual(llamadas, { icehockey_nhl: 2, mma_mixed_martial_arts: 2 }, 'una más por deporte, no ocho');
});

test('6b · el botón ↻ que llega mientras el fondo está frenado vuelve a pedir como manual (no hereda el freno)', async () => {
  const p = programador({ deportes: [NHL] });
  fondoFrenado();
  let abrir!: () => void;
  puerta = new Promise((r) => (abrir = r));
  const ciclo = p.tic();
  const boton = p.refrescar('nhl', 'manual');
  abrir();
  await ciclo;
  const r = await boton;
  assert.equal(r.resultado, 'con_cuotas');
  assert.equal(llamadas.icehockey_nhl, 1, 'el fondo no llegó a llamar; el botón, una vez');
});

// ---------------------------------------------------------------------------
// Robustez del latido y frescura compartida con `npm run odds`
// ---------------------------------------------------------------------------
test('un error después del ciclo (banco de papel, avisos) no para el programador', async () => {
  let n = 0;
  const p = programador({ deportes: [NHL] });
  p.alTerminarCiclo(() => {
    n++;
    throw new Error('el banco de papel explotó');
  });
  await p.tic();
  avanzar(121 * MIN);
  await p.tic();
  assert.equal(n, 2, 'el segundo ciclo corre');
  assert.equal(llamadas.icehockey_nhl, 2);
});

test('lo que trae `npm run odds` (otro proceso) cuenta como fresco: abrir la app no lo repite', async () => {
  const p = programador({ deportes: [NHL] });
  await NHL.refrescar(true); // como el comando: escribe lo que contestó cada clave, no el estado del programador
  assert.equal(llamadas.icehockey_nhl, 1);
  assert.deepEqual(p.alDia(), []);
  await p.esperar();
  assert.equal(llamadas.icehockey_nhl, 1);
});

test('error permanente (clave inválida): sin reintentos rápidos, y al abrir como mucho uno por hora', async () => {
  const p = programador({ deportes: [NHL] });
  respuesta.icehockey_nhl = '401';
  await p.tic();
  const e = leerEstado(NHL);
  assert.equal(e.resultado, 'error');
  assert.equal(e.causa, 'clave_invalida');
  assert.equal(e.proximoReintento, null);
  for (let i = 0; i < 5; i++) {
    avanzar(10 * MIN);
    await p.tic();
    p.alDia();
    await p.esperar();
  }
  assert.equal(llamadas.icehockey_nhl, 1);
  avanzar(15 * MIN);
  p.alDia();
  await p.esperar();
  assert.equal(llamadas.icehockey_nhl, 2, 'pasada la hora, al abrir se vuelve a probar (por si ya se arregló)');
});

test('sin clave no hay nada que recuperar al abrir; con CUOTAS_AL_USAR_MINUTOS=0 tampoco', async () => {
  assert.deepEqual(programador({ clave: () => false }).alDia(), []);
  assert.deepEqual(programador({ usoMin: () => 0 }).alDia(), []);
  assert.equal(total(), 0);
});

// ---------------------------------------------------------------------------
// Revisión de security-reviewer (6-dic)
// ---------------------------------------------------------------------------
const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('S1 · frenado por el tope diario de «uso»: abrir la app no lo repite en cada visita (una pasada por hora como mucho)', async () => {
  setMeta('odds:usoDia', JSON.stringify({ dia: hoyLocal(), creditos: 200 })); // tope del 1 % de 20.000, gastado
  const p = programador({ deportes: [NHL] });
  assert.deepEqual(p.alDia(), ['nhl']);
  await p.esperar();
  assert.equal(leerEstado(NHL).resultado, 'frenado');
  assert.equal(leerEstado(NHL).ultimoMotivo, 'uso');
  for (let i = 0; i < 5; i++) {
    avanzar(5 * MIN);
    assert.deepEqual(p.alDia(), [], 'frenado por su propio tope: no se vuelve a intentar hasta pasada la hora');
  }
  assert.equal(total(), 0);
});

test('S2 · el botón ↻ que llega durante una pasada «uso» frenada por el tope pide como manual', async () => {
  setMeta('odds:usoDia', JSON.stringify({ dia: hoyLocal(), creditos: 200 }));
  const p = programador({ deportes: [NHL] });
  p.alDia();
  const r = await p.refrescar('nhl', 'manual');
  await p.esperar();
  assert.equal(r.resultado, 'con_cuotas', 'el manual se salta el tope de «uso»');
  assert.equal(llamadas.icehockey_nhl, 1);
});

test('S4 · con el fondo apagado (AUTO_REFRESH_MINUTES=0) el latido no reintenta por su cuenta', async () => {
  const p = programador({ deportes: [NHL], intervaloFondoMin: () => 0 });
  respuesta.icehockey_nhl = 'sin_red';
  p.alDia();
  await p.esperar();
  assert.equal(leerEstado(NHL).resultado, 'error_transitorio');
  assert.equal(llamadas.icehockey_nhl, 1);
  for (let i = 0; i < 10; i++) {
    avanzar(10 * MIN);
    await p.tic();
  }
  assert.equal(llamadas.icehockey_nhl, 1, 'apagado es apagado: con la app cerrada no se gasta nada');
});

// ---------------------------------------------------------------------------
// Revisión de quant-reviewer (6-dic)
// ---------------------------------------------------------------------------
/** Un deporte con dos claves: la primera contesta y la segunda según `respuesta`. */
function deporteDoble(sport: DefDeporte['sport'], prefijo: DefDeporte['prefijo'], a: string, b: string, masAntigua?: () => string | null): DefDeporte {
  return {
    sport,
    prefijo,
    hayDatos: () => true,
    masAntigua,
    refrescar: async (modo: ModoGasto) => {
      const outs = [];
      for (const clave of [a, b]) {
        try {
          outs.push(outcomeOk(clave, await requestOdds(clave, { manual: modo })));
        } catch (e) {
          outs.push(outcomeError(clave, e, e instanceof OddsBudgetSkip));
        }
      }
      recordKeyOutcomes(prefijo, outs);
      return outs.length;
    },
  };
}

test('Q1 · el ciclo solo se salta lo renovado hace menos de 15 min, no medio intervalo (el banco apuesta tras el ciclo)', async () => {
  const p = programador({ deportes: [NHL], intervaloFondoMin: () => 720 });
  await p.tic(); // ciclo en t0
  avanzar(700 * MIN);
  p.alDia(); // una visita renueva
  await p.esperar();
  assert.equal(llamadas.icehockey_nhl, 2);
  avanzar(30 * MIN); // vence el ciclo; la visita fue hace 30 min
  let resumen: { completo: boolean } | null = null;
  p.alTerminarCiclo((r) => (resumen = r));
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 3, 'con medio intervalo (360 min) se lo saltaba y el banco apostaba precios de 5 h');
  assert.equal(resumen!.completo, true);
  // Una visita hace 10 min sí se salta, y entonces el ciclo no es completo (no mide el gasto).
  avanzar(710 * MIN);
  p.alDia();
  await p.esperar();
  avanzar(10 * MIN);
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 4);
  assert.equal(resumen!.completo, false);
});

test('Q6 · un ciclo frenado o a medias no cuenta como completo (no acorta el intervalo)', async () => {
  let resumen: { completo: boolean } | null = null;
  const p = programador({ deportes: [NHL] });
  p.alTerminarCiclo((r) => (resumen = r));
  fondoFrenado();
  await p.tic();
  assert.equal(resumen!.completo, false, 'frenado');
  getDb().prepare("DELETE FROM meta WHERE key LIKE 'cuotas:%'").run();
  getDb().prepare(`DELETE FROM ${LEDGER_SCHEMA === 'main' ? '' : `${LEDGER_SCHEMA}.`}settings WHERE key LIKE 'programador-cuotas:%'`).run();
  cupo = { used: 100, remaining: 19900 };
  setMeta('odds:requestsUsed', '100');
  setMeta('odds:requestsRemaining', '19900');
  const doble = deporteDoble('football', 'fb_', 'soccer_epl', 'soccer_spain_la_liga');
  respuesta.soccer_spain_la_liga = '500';
  const q = programador({ deportes: [doble] });
  q.alTerminarCiclo((r) => (resumen = r));
  await q.tic();
  assert.equal(leerEstado(doble).resultado, 'con_cuotas');
  assert.equal(resumen!.completo, false, 'una liga falló: lo medido no es un ciclo');
});

test('Q8 · el freno se guarda con su causa: ritmo (fondo) o tope_uso (al abrir)', async () => {
  const p = programador({ deportes: [NHL] });
  fondoFrenado();
  await p.tic();
  assert.equal(leerEstado(NHL).causa, 'ritmo');
  setMeta('odds:usoDia', JSON.stringify({ dia: hoyLocal(), creditos: 200 }));
  p.alDia();
  await p.esperar();
  assert.equal(leerEstado(NHL).resultado, 'frenado');
  assert.equal(leerEstado(NHL).causa, 'tope_uso');
});

test('Q4 · un deporte con precios viejos a la vista no cuenta como fresco: el ciclo no se lo salta', async () => {
  const viejo = new Date(Date.now() - 10 * H).toISOString();
  const doble = deporteDoble('football', 'fb_', 'soccer_epl', 'soccer_spain_la_liga', () => viejo);
  const p = programador({ deportes: [doble], intervaloFondoMin: () => 120 });
  await p.tic();
  assert.ok(leerEstado(doble).masAntigua === viejo);
  avanzar(115 * MIN);
  p.alDia(); // renueva (la liga vieja sigue vieja: la simulación siempre la da por vieja)
  await p.esperar();
  avanzar(6 * MIN);
  const antes = total();
  await p.tic();
  assert.equal(total() - antes, 2, 'con una liga de hace 10 h a la vista, el ciclo vuelve a pedir');
});

// ---------------------------------------------------------------------------
// Revisión de data-guardian (6-dic)
// ---------------------------------------------------------------------------
test('M1 · lo que lance un deporte fuera de su petición no corta el ciclo: los demás y lo de después del ciclo siguen', async () => {
  const roto: DefDeporte = { ...NHL, masAntigua: () => { throw new Error('database is locked'); } };
  let despues = 0;
  const p = programador({ deportes: [roto, UFC] });
  p.alTerminarCiclo(() => despues++);
  await p.tic();
  assert.equal(llamadas.mma_mixed_martial_arts, 1, 'la UFC se pide aunque la NHL falle antes de preguntar');
  assert.equal(despues, 1, 'liquidar, predecir y apostar siguen corriendo');
});

test('M2 · una petición colgada se corta (sin_red) y no congela el latido ni el botón', async () => {
  const { fijarTiempoPeticion } = await import('../oddsApi.ts');
  fijarTiempoPeticion(50);
  // El temporizador de AbortSignal.timeout no retiene el proceso (en el servidor lo retiene el socket).
  const vivo = setInterval(() => {}, 1000);
  try {
    simularFetch((_url, init) => new Promise((_, rechazar) => init?.signal?.addEventListener('abort', () => rechazar(new DOMException('timeout', 'TimeoutError')))));
    const p = programador({ deportes: [NHL] });
    await p.tic();
    assert.equal(leerEstado(NHL).resultado, 'error_transitorio');
    assert.equal(leerEstado(NHL).causa, 'sin_red');
  } finally {
    clearInterval(vivo);
    fijarTiempoPeticion(null);
    instalarProveedor();
  }
});

test('M3 · si contestó pero falló al guardar, no se reintenta pagando otra vez', async () => {
  const guardaMal: DefDeporte = {
    ...NHL,
    refrescar: async (modo: ModoGasto) => {
      await NHL.refrescar(modo);
      throw new Error('cuotas descargadas que no se guardaron en el histórico');
    },
  };
  const p = programador({ deportes: [guardaMal] });
  await p.tic();
  const e = leerEstado(guardaMal);
  assert.equal(e.resultado, 'con_cuotas', 'el proveedor contestó: lo que falló es nuestro');
  assert.equal(e.proximoReintento, null);
  for (let i = 0; i < 6; i++) {
    avanzar(10 * MIN);
    await p.tic();
  }
  assert.equal(llamadas.icehockey_nhl, 1);
});

test('M4 · un reintento se apunta antes de pedir: si el proceso muere a mitad, el siguiente no lo repite enseguida', async () => {
  const p = programador({ deportes: [NHL] });
  respuesta.icehockey_nhl = 'sin_red';
  await p.tic();
  avanzar(2 * MIN);
  // El reintento empieza y el proceso «muere» antes de terminar: se mira lo apuntado durante la petición.
  const visto: { e: ReturnType<typeof leerEstado> | null } = { e: null };
  const colgado: DefDeporte = { ...NHL, refrescar: async () => { visto.e = leerEstado(NHL); throw new Error('muerto'); } };
  const q = programador({ deportes: [colgado] });
  await q.tic();
  assert.ok(visto.e);
  assert.equal(visto.e.fallosSeguidos, 2, 'el intento en curso ya cuenta');
  assert.ok(Date.parse(visto.e.proximoReintento!) > t, 'y el siguiente ya está más adelante');
});

test('B4 · una hora guardada en el futuro (reloj corregido) no lo congela todo', async () => {
  const p = programador({ deportes: [NHL] });
  setMeta('programador-cuotas:ultimoCiclo', new Date(t + 5 * 86_400_000).toISOString());
  await p.tic();
  assert.equal(llamadas.icehockey_nhl, 1);
});

test('B6 · el estado del programador y el gasto «al usar» viven en el libro mayor, no viajan con la historia', async () => {
  const { claveEsLedger } = await import('../db/tables.ts');
  for (const k of ['programador-cuotas:estado:nhl', 'programador-cuotas:ultimoCiclo', 'odds:usoDia', 'odds:usoMes']) assert.ok(claveEsLedger(k), k);
  // Un prefijo tan corriente como «cuotas:» aparecería en cualquier texto de la historia publicada y
  // haría saltar check-publishable (data-guardian, 6-dic).
  assert.equal(claveEsLedger('cuotas: sin renovar'), false);
});

test('N1 · un ciclo que no llegó a empezar (no pudo apuntarse) no cuenta como completo (data-guardian, 6-dic)', async () => {
  let resumen: { completo: boolean; resultados: unknown[] } | null = null;
  const roto = programador({ deportes: [NHL], intervaloFondoMin: () => { throw new Error('database is locked'); } });
  roto.alTerminarCiclo((r) => (resumen = r));
  await roto.tic();
  // El intervalo lanza antes del ciclo: nada que terminar, y el latido sigue vivo.
  assert.equal(resumen, null);
  const p = programador({ deportes: [] });
  p.alTerminarCiclo((r) => (resumen = r));
  await p.tic();
  assert.equal(resumen!.completo, false, 'sin deportes no se midió un ciclo');
});

test('B4b · un próximo reintento absurdo (reloj corregido) tampoco bloquea «al usar» (data-guardian, 6-dic)', async () => {
  const p = programador({ deportes: [NHL], intervaloFondoMin: () => 0 });
  respuesta.icehockey_nhl = 'sin_red';
  p.alDia();
  await p.esperar();
  // Alguien movió el reloj: el reintento queda a cinco días.
  const e = leerEstado(NHL);
  setMeta('programador-cuotas:estado:nhl', JSON.stringify({ ...e, masAntigua: undefined, proximoReintento: new Date(t + 5 * 86_400_000).toISOString() }));
  respuesta.icehockey_nhl = 'precio';
  avanzar(61 * MIN);
  assert.deepEqual(p.alDia(), ['nhl']);
  await p.esperar();
  assert.equal(leerEstado(NHL).resultado, 'con_cuotas');
});
