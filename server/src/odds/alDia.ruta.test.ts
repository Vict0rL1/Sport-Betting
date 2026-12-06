// Las rutas de «cuotas al usar la app» (investigación del 6-dic), por HTTP y con el proveedor simulado.
//
//   · GET /api/estado SOLO LEE: una pestaña abierta que lo consulta cada pocos minutos no puede
//     convertirse en las consultas continuas de 24 horas que el dueño descartó.
//   · POST /api/cuotas/al-dia (al cargar o volver a la app) pide lo viejo UNA vez, aunque lleguen
//     varias pestañas a la vez, y contesta enseguida con el estado de cada deporte.
//   · el botón ↻ comparte esa petición en vez de duplicarla.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../test/setup.ts';

const { buildApp } = await import('../app.ts');
const { configAuth } = await import('../auth/mode.ts');
const { LimiteDeIntentos } = await import('../auth/rateLimit.ts');
const { getDb, setMeta } = await import('../db.ts');
const { programadorCuotas } = await import('./deportesCuotas.ts');
const { validar, ESQUEMA_ESTADO, ESQUEMA_CUOTAS_AL_DIA } = await import('../api/schemas.ts');

const e = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const app = await buildApp({ auth: { config: configAuth(e), limite: new LimiteDeIntentos() }, servirWeb: false, logger: false, entorno: e });
await app.ready();

// Solo el tenis tiene archivo en esta base: es el único deporte que se puede pedir.
getDb().prepare("INSERT OR IGNORE INTO players (id, tour, name) VALUES (1, 'atp', 'Jannik Sinner'), (2, 'atp', 'Carlos Alcaraz')").run();
setMeta('odds:requestsUsed', '1000');
setMeta('odds:requestsRemaining', '19000');
setMeta('odds:planTotal', '20000');
setMeta('odds:quotaCheckedAt', new Date().toISOString());

const kickoff = new Date(Date.now() + 2 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
let odds = 0;
let listados = 0;
let puerta: Promise<void> | null = null;
simularFetch(async (url) => {
  const h = { 'x-requests-remaining': '19000', 'x-requests-used': '1000', 'content-type': 'application/json' };
  if (url.includes('/v4/sports/?')) {
    listados++;
    return new Response(JSON.stringify([{ key: 'tennis_atp_aus_open', group: 'Tennis', title: 'ATP Australian Open', active: true, has_outrights: false }]), { status: 200, headers: h });
  }
  odds++;
  if (puerta) await puerta;
  return new Response(
    JSON.stringify([{ id: 'ao-1', sport_key: 'tennis_atp_aus_open', commence_time: kickoff, home_team: 'Jannik Sinner', away_team: 'Carlos Alcaraz', bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Jannik Sinner', price: 1.9 }, { name: 'Carlos Alcaraz', price: 1.95 }] }] }] }]),
    { status: 200, headers: h },
  );
});

test('GET /api/estado solo lee: consultarlo diez veces no pide nada al proveedor', async () => {
  for (let i = 0; i < 10; i++) {
    const r = await app.inject({ method: 'GET', url: '/api/estado' });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(validar(r.json(), ESQUEMA_ESTADO), []);
  }
  assert.equal(odds + listados, 0);
  const tenis = (await app.inject({ method: 'GET', url: '/api/estado' })).json().cuotasDeportes.find((d: { sport: string }) => d.sport === 'tennis');
  assert.equal(tenis.estado, 'sin_consultar');
  const futbol = (await app.inject({ method: 'GET', url: '/api/estado' })).json().cuotasDeportes.find((d: { sport: string }) => d.sport === 'football');
  assert.equal(futbol.estado, 'sin_datos', 'sin archivo de fútbol, no se piden sus cuotas');
});

test('POST /api/cuotas/al-dia: cinco pestañas a la vez y el botón ↻ → una sola petición de cuotas', async () => {
  let abrir!: () => void;
  puerta = new Promise((r) => (abrir = r));
  const pestanas = await Promise.all(Array.from({ length: 5 }, () => app.inject({ method: 'POST', url: '/api/cuotas/al-dia' })));
  for (const r of pestanas) {
    assert.equal(r.statusCode, 200);
    assert.deepEqual(validar(r.json(), ESQUEMA_CUOTAS_AL_DIA), []);
  }
  assert.deepEqual(pestanas.map((r) => r.json().iniciados.join(',')).filter(Boolean), ['tennis'], 'solo la primera la inicia');
  const enMarcha = pestanas[0].json().deportes.find((d: { sport: string }) => d.sport === 'tennis');
  assert.equal(enMarcha.estado, 'actualizando', 'la pantalla sabe que se está actualizando');
  const boton = app.inject({ method: 'POST', url: '/api/refresh' });
  await new Promise((r) => setTimeout(r, 20));
  abrir();
  const b = await boton;
  assert.equal(b.statusCode, 200);
  await programadorCuotas().esperar();
  assert.equal(odds, 1, 'una petición de cuotas para todo');
  const tenis = (await app.inject({ method: 'GET', url: '/api/estado' })).json().cuotasDeportes.find((d: { sport: string }) => d.sport === 'tennis');
  assert.equal(tenis.estado, 'al_dia');
  assert.equal(tenis.viejas, false);
  assert.ok(tenis.ultimaConCuotas);
  // Volver a la pestaña enseguida no gasta.
  const otra = await app.inject({ method: 'POST', url: '/api/cuotas/al-dia' });
  assert.deepEqual(otra.json().iniciados, []);
  assert.equal(odds, 1);
});

test('S3 · ↻ sigue como antes: no deja una fila de ingesta por clic (security-reviewer, 6-dic)', async () => {
  const filas = () => (getDb().prepare('SELECT COUNT(*) AS n FROM ingestion_runs').get() as { n: number }).n;
  const antes = filas();
  for (let i = 0; i < 3; i++) assert.equal((await app.inject({ method: 'POST', url: '/api/refresh' })).statusCode, 200);
  assert.equal(filas(), antes);
});

test('Q4 · un torneo que no contestó deja precios de hace 10 h a la vista: el deporte sale «viejas», no «al día» (quant-reviewer, 6-dic)', async () => {
  const hace10h = new Date(Date.now() - 10 * 3_600_000).toISOString();
  const kick = new Date(Date.now() + 86_400_000).toISOString();
  getDb()
    .prepare("INSERT OR REPLACE INTO upcoming_matches (id, tour, tournament_id, tournament_name, surface, commence_time, p1_name, p2_name, p1_id, p2_id, p1_odds, p2_odds, books, source, updated_at) VALUES ('viejo-1','wta','wta-x','WTA X','', ?, 'A', 'B', NULL, NULL, 1.8, 2.0, 3, 'live', ?)")
    .run(kick, hace10h);
  const tenis = (await app.inject({ method: 'GET', url: '/api/estado' })).json().cuotasDeportes.find((d: { sport: string }) => d.sport === 'tennis');
  assert.equal(tenis.estado, 'viejas');
  assert.equal(tenis.viejas, true);
  assert.equal(tenis.masAntigua, hace10h);
  getDb().prepare("DELETE FROM upcoming_matches WHERE id = 'viejo-1'").run();
});
