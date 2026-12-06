// La ingesta de cuotas del tenis con The Odds API simulada (investigación del 6-dic).
//
// EL FALLO: `ingestOdds` vaciaba la tabla ANTES de preguntar. Una pasada frenada por el presupuesto,
// sin red o con el proveedor caído cambiaba los partidos reales por los de demostración, y además
// movía «cuotas actualizadas» a ahora. Es la mitad tenística de «al día siguiente salen las demo».
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { simularFetch } from '../test/setup.ts';

const { refreshOdds } = await import('./odds.ts');
const { getDb, getMeta, setMeta } = await import('../db.ts');
const { olvidarListaDeportes } = await import('../oddsQuota.ts');

const cabeceras = { 'x-requests-remaining': '19000', 'x-requests-used': '1000', 'content-type': 'application/json' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cabeceras });
const SPORTS = [{ key: 'tennis_atp_aus_open', group: 'Tennis', title: 'ATP Australian Open', active: true, has_outrights: false }];
const kickoff = new Date(Date.now() + 2 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const EVENTO = {
  id: 'ao-1',
  sport_key: 'tennis_atp_aus_open',
  commence_time: kickoff,
  home_team: 'Jannik Sinner',
  away_team: 'Carlos Alcaraz',
  bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Jannik Sinner', price: 1.9 }, { name: 'Carlos Alcaraz', price: 1.95 }] }] }],
};

function api(odds: () => Response, sports: () => Response = () => json(200, SPORTS)) {
  simularFetch((url) => {
    if (url.includes('/v4/sports/?')) return sports();
    return odds();
  });
}

const filas = () => getDb().prepare('SELECT id, source, p1_odds FROM upcoming_matches ORDER BY id').all() as { id: string; source: string; p1_odds: number | null }[];

beforeEach(async () => {
  olvidarListaDeportes();
  // Un cupo sano de este mes: el freno de ritmo no salta salvo en el test que lo provoca.
  setMeta('odds:requestsUsed', '1000');
  setMeta('odds:requestsRemaining', '19000');
  setMeta('odds:planTotal', '20000');
  setMeta('odds:quotaCheckedAt', new Date().toISOString());
  api(() => json(200, [EVENTO]));
  await refreshOdds(false);
  olvidarListaDeportes();
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['ao-1', 'live']], 'la pasada buena deja el partido real');
});

async function pasadaQueNoPregunta(): Promise<string | null> {
  const antes = getMeta('odds_refreshed_at');
  const r = await refreshOdds(false);
  assert.equal(r.source, 'live', 'con partidos reales por delante, no se cae a demostración');
  assert.deepEqual(filas().map((f) => [f.id, f.source, f.p1_odds]), [['ao-1', 'live', 1.9]], 'el partido real y su precio se quedan');
  assert.equal(getMeta('odds_refreshed_at'), antes, '«cuotas actualizadas» no se mueve si no se renovó nada');
  return antes;
}

test('el proveedor falla (500): se quedan las cuotas reales, sin demostración', async () => {
  api(() => json(500, { message: 'boom' }));
  await pasadaQueNoPregunta();
});

test('sin red al pedir el listado: se quedan las cuotas reales', async () => {
  api(
    () => json(200, [EVENTO]),
    () => {
      throw new TypeError('fetch failed');
    },
  );
  await pasadaQueNoPregunta();
});

test('el freno de ritmo mensual salta (fondo): se quedan las cuotas reales y no se llega a pedir /odds', async () => {
  setMeta('odds:requestsUsed', '15000');
  setMeta('odds:requestsRemaining', '5000');
  setMeta('odds:quotaCheckedAt', new Date().toISOString());
  api(() => {
    throw new Error('no debía pedirse /odds con el freno puesto');
  });
  // El listado (gratis) trae las cabeceras de un cupo por delante del ritmo.
  simularFetch((url) => {
    if (url.includes('/v4/sports/?')) return new Response(JSON.stringify(SPORTS), { status: 200, headers: { ...cabeceras, 'x-requests-used': '15000', 'x-requests-remaining': '5000' } });
    throw new Error('no debía pedirse /odds con el freno puesto');
  });
  await pasadaQueNoPregunta();
});

test('el proveedor contesta y ya no hay partidos: eso sí renueva (ausencia legítima de mercado)', async () => {
  api(() => json(200, []));
  const r = await refreshOdds(false);
  assert.equal(filas().filter((f) => f.source === 'live').length, 0, 'lo que el proveedor ya no lista se va');
  assert.equal(r.source, 'fixture');
  assert.equal(getMeta('odds_fallback_reason'), 'sin_eventos');
});

test('a medias: contesta el ATP y falla el WTA → el WTA conserva sus filas y su hora; el ATP se renueva (data-guardian, 6-dic)', async () => {
  const DOS = [...SPORTS, { key: 'tennis_wta_aus_open', group: 'Tennis', title: 'WTA Australian Open', active: true, has_outrights: false }];
  const wta = { ...EVENTO, id: 'ao-w1', sport_key: 'tennis_wta_aus_open', home_team: 'Iga Swiatek', away_team: 'Coco Gauff', bookmakers: [{ key: 'pinnacle', title: 'Pinnacle', markets: [{ key: 'h2h', outcomes: [{ name: 'Iga Swiatek', price: 1.7 }, { name: 'Coco Gauff', price: 2.2 }] }] }] };
  olvidarListaDeportes();
  simularFetch((url) => (url.includes('/v4/sports/?') ? json(200, DOS) : json(200, url.includes('tennis_wta') ? [wta] : [EVENTO])));
  await refreshOdds(false);
  const horaWta = (getDb().prepare("SELECT updated_at FROM upcoming_matches WHERE id = 'ao-w1'").get() as { updated_at: string }).updated_at;
  await new Promise((r) => setTimeout(r, 5));
  olvidarListaDeportes();
  const nuevo = { ...EVENTO, id: 'ao-2' };
  simularFetch((url) => (url.includes('/v4/sports/?') ? json(200, DOS) : url.includes('tennis_wta') ? json(500, { message: 'boom' }) : json(200, [nuevo])));
  const r = await refreshOdds(false);
  assert.equal(r.source, 'live');
  assert.deepEqual(filas().map((f) => [f.id, f.source]), [['ao-2', 'live'], ['ao-w1', 'live']], 'el ATP renovado (ao-1 ya no está), el WTA conservado');
  assert.equal((getDb().prepare("SELECT updated_at FROM upcoming_matches WHERE id = 'ao-w1'").get() as { updated_at: string }).updated_at, horaWta, 'con la hora de cuando llegó');
});
