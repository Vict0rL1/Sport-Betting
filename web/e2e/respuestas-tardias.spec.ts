// Revisión del 24 de diciembre: una respuesta que llega tarde no escribe encima de lo que se eligió
// después (deportes y Mis apuestas), y una apuesta que no se guarda, no se liquida o no se borra dice
// por qué. Todo simulado: ni red ni libro mayor.
import fs from 'node:fs';
import { test, expect, type Page, type Route } from '@playwright/test';

test.use({ timezoneId: 'Europe/Madrid', serviceWorkers: 'block' });

type Json = Record<string, unknown>;

/** Una respuesta retenida: no sale hasta que la prueba la suelta. */
function retener(): { espera: Promise<void>; soltar: () => void } {
  let soltar: () => void = () => {};
  const espera = new Promise<void>((ok) => (soltar = ok));
  return { espera, soltar };
}

async function preparar(page: Page, extra: Record<string, string> = {}): Promise<void> {
  // Los escudos de los partidos simulados están en internet, y las pruebas no salen a la red.
  await page.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname), (r) => r.abort());
  await page.addInitScript((x) => {
    localStorage.setItem('predictor.recorrido', '1');
    for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v);
  }, extra);
}

/** Un partido por venir con la forma de la API de su deporte y el nombre que se pida. */
function partido(sport: string, id: string, local: string, cambios: Json): Json {
  const item = JSON.parse(fs.readFileSync(new URL(`./fixtures/${sport}-ficha.json`, import.meta.url), 'utf8')) as Json;
  const g = (item.game ?? item.fixture ?? item.match) as Json;
  Object.assign(g, { id, commence_time: new Date(Date.now() + 22 * 3_600_000).toISOString(), [sport === 'tennis' ? 'p1_name' : 'home_name']: local }, cambios);
  if (item.outcome) item.outcome = { ...(item.outcome as Json), started: false, result: null };
  return item;
}

// ---------------------------------------------------------------------------
// 1. Cambiar de liga mientras «Actualizar» trabaja
// ---------------------------------------------------------------------------
for (const { ruta, sport, partidos, primera, segunda, nombre } of [
  { ruta: '/futbol', sport: 'football', partidos: 'fixtures', primera: 'epl', segunda: 'laliga', nombre: 'LaLiga' },
  { ruta: '/baloncesto', sport: 'basketball', partidos: 'games', primera: 'nba', segunda: 'wnba', nombre: 'WNBA' },
  { ruta: '/beisbol', sport: 'baseball', partidos: 'games', primera: 'mlb', segunda: 'npb', nombre: 'NPB' },
  { ruta: '/nfl', sport: 'nfl', partidos: 'games', primera: 'nfl', segunda: 'ncaaf', nombre: 'NCAA' },
]) {
  test(`24-dic: en ${ruta}, cambiar de liga mientras se actualiza no trae los partidos de la anterior`, async ({ page }) => {
    await preparar(page);
    const { espera, soltar } = retener();
    let actualizado = false;
    await page.route(`**/api/${sport}/leagues`, async (r) => {
      const res = await r.fetch();
      const con = { hasUpcoming: true, upcomingCount: 1, matches: 100, games: 100 };
      await r.fulfill({ response: res, json: ((await res.json()) as Json[]).map((l) => (l.id === primera || l.id === segunda ? { ...l, ...con } : l)) });
    });
    await page.route(`**/api/${sport}/meta`, async (r) => {
      const res = await r.fetch();
      const m = (await res.json()) as { counts: Json };
      const n = actualizado ? 7_654_321 : 1_234_567;
      await r.fulfill({ response: res, json: { ...m, counts: { ...m.counts, matches: n, games: n } } });
    });
    await page.route(`**/api/${sport}/${partidos}/upcoming?*`, (r) => {
      const liga = new URL(r.request().url()).searchParams.get('league')!;
      return r.fulfill({ json: [partido(sport, `sint-${liga}`, `Equipo de ${liga}`, { league: liga })] });
    });
    await page.route(`**/api/${sport}/refresh`, async (r) => {
      await espera;
      actualizado = true;
      await r.fulfill({ json: { ok: true, source: 'fixture', count: 1 } });
    });

    await page.goto(`${ruta}/${primera}`);
    const anterior = page.locator('main').getByText(`Equipo de ${primera}`);
    const elegida = page.locator('main').getByText(`Equipo de ${segunda}`);
    await expect(anterior.first()).toBeVisible();
    await page.getByRole('button', { name: /Actualizar$/ }).click();
    await page.locator(`button[title^="${nombre} ·"]`).click();
    await expect(page).toHaveURL(new RegExp(`${ruta}/${segunda}`));
    await expect(elegida.first()).toBeVisible();

    soltar();
    // Los contadores sí se ponen al día: la actualización terminó y escribió lo que no es de una liga.
    await expect(page.getByText(/7\.654\.321 partidos/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Actualizar$/ })).toBeEnabled();
    await expect(anterior).toHaveCount(0);
    await expect(elegida.first()).toBeVisible();
  });
}

test('24-dic: sin cambiar de liga, «Actualizar» sí trae los partidos nuevos', async ({ page }) => {
  await preparar(page);
  let actualizado = false;
  await page.route('**/api/nfl/leagues', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: ((await res.json()) as Json[]).map((l) => ({ ...l, hasUpcoming: true, upcomingCount: 1, games: 100 })) });
  });
  await page.route('**/api/nfl/games/upcoming?*', (r) => r.fulfill({ json: [partido('nfl', 'sint-1', actualizado ? 'Equipo nuevo' : 'Equipo viejo', { league: 'nfl' })] }));
  await page.route('**/api/nfl/refresh', (r) => {
    actualizado = true;
    return r.fulfill({ json: {} });
  });
  await page.goto('/nfl/nfl');
  await expect(page.locator('main').getByText('Equipo viejo').first()).toBeVisible();
  await page.getByRole('button', { name: /Actualizar$/ }).click();
  await expect(page.locator('main').getByText('Equipo nuevo').first()).toBeVisible();
  await expect(page.locator('main').getByText('Equipo viejo')).toHaveCount(0);
});

/** Tenis: ATP solo tiene Wimbledon y Roland Garros; WTA, solo el US Open. */
async function tenis(page: Page): Promise<() => void> {
  await preparar(page);
  const { espera, soltar } = retener();
  const torneo = (id: string, name: string, tours: string[]) => ({ id, name, category: 'grand_slam', surface: 'Hard', tours, hasUpcoming: true, upcomingCount: 1 });
  await page.route('**/api/tournaments?*', (r) => {
    const atp = new URL(r.request().url()).searchParams.get('tour') === 'atp';
    return r.fulfill({ json: { categories: {}, tournaments: atp ? [torneo('wimbledon', 'Wimbledon', ['atp', 'wta']), torneo('roland_garros', 'Roland Garros', ['atp', 'wta'])] : [torneo('us_open', 'US Open', ['atp', 'wta'])] } });
  });
  await page.route('**/api/matches/upcoming?*', (r) => {
    const q = new URL(r.request().url()).searchParams;
    const [tour, torneoId] = [q.get('tour')!, q.get('tournament')!];
    return r.fulfill({ json: [partido('tennis', `sint-${tour}-${torneoId}`, `Jugador de ${tour} en ${torneoId}`, { tour, tournament_id: torneoId })] });
  });
  await page.route('**/api/refresh', async (r) => {
    await espera;
    await r.fulfill({ json: { ok: true, source: 'fixture', count: 1 } });
  });
  await page.goto('/tenis/atp?torneo=wimbledon');
  await expect(page.locator('main').getByText('Jugador de atp en wimbledon').first()).toBeVisible();
  await page.getByRole('button', { name: /Actualizar$/ }).click();
  return soltar;
}

test('24-dic: en /tenis, cambiar de circuito mientras se actualiza no trae ni partidos ni torneos del anterior', async ({ page }) => {
  const soltar = await tenis(page);
  await page.getByRole('button', { name: 'WTA', exact: true }).click();
  const elegido = page.locator('main').getByText('Jugador de wta en us_open');
  await expect(elegido.first()).toBeVisible();
  soltar();
  await expect(page.getByRole('button', { name: /Actualizar$/ })).toBeEnabled();
  await expect(page.locator('main').getByText('Jugador de atp en wimbledon')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^US Open/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Wimbledon/ })).toHaveCount(0);
  await expect(page).toHaveURL(/torneo=us_open/);
  await expect(elegido.first()).toBeVisible();
});

test('24-dic: en /tenis, cambiar de torneo mientras se actualiza no trae los partidos del anterior', async ({ page }) => {
  const soltar = await tenis(page);
  await page.getByRole('button', { name: /^Roland Garros/ }).click();
  const elegido = page.locator('main').getByText('Jugador de atp en roland_garros');
  await expect(elegido.first()).toBeVisible();
  soltar();
  await expect(page.getByRole('button', { name: /Actualizar$/ })).toBeEnabled();
  await expect(page.locator('main').getByText('Jugador de atp en wimbledon')).toHaveCount(0);
  await expect(elegido.first()).toBeVisible();
});

// ---------------------------------------------------------------------------
// 2. El formulario de apuestas
// ---------------------------------------------------------------------------
const HORA_A = '2027-01-10T18:00:00.000Z';
const HORA_B = '2027-01-12T20:30:00.000Z';
const BORRADOR = JSON.stringify({
  sport: 'nhl', league: 'nhl', event: 'Partido A', market: 'moneyline', match_key: 'nhl|e2e|A', snapshot_id: 102, commence_time: HORA_A,
  estimacion: { captured_at: '2026-12-20T08:15:00Z', outcomes: ['Local A', 'Visitante A'], probs: [0.62, 0.38], model_version: 'nhl-sintetica-3' },
});
const candidato = (letra: string, commenceTime: string) => ({ sport: 'nhl', league: 'nhl', event: `Partido ${letra}`, commenceTime, matchKey: `nhl|e2e|${letra}`, sides: [{ label: `Local ${letra}`, modelProb: 0.55, marketProb: 0.54, odds: 1.8 }] });

/** La lista de partidos del formulario: la única con «Elige un partido…». */
const elegirPartido = (page: Page) => page.locator('select').filter({ has: page.locator('option[value^="nhl|e2e|"]') });

/** Mis apuestas con la API simulada; `alGuardar` contesta al POST. Devuelve lo enviado. */
async function formulario(page: Page, alGuardar: (r: Route) => Promise<void>, extra: Record<string, string> = {}): Promise<Json[]> {
  const enviadas: Json[] = [];
  await preparar(page, extra);
  await page.route((u) => u.pathname === '/api/bets', async (r) => {
    if (r.request().method() !== 'POST') return r.fulfill({ json: { bets: [] } });
    enviadas.push(r.request().postDataJSON() as Json);
    return alGuardar(r);
  });
  await page.route('**/api/bets/candidates', (r) => r.fulfill({ json: { candidates: [candidato('A', HORA_A), candidato('B', HORA_B)] } }));
  return enviadas;
}

test('24-dic: con una estimación enlazada, elegir otro partido suelta el enlace y la hora del primero', async ({ page }) => {
  const enviadas = await formulario(page, (r) => r.fulfill({ status: 201, json: { id: 1 } }), { 'predictor.borradorApuesta': BORRADOR });
  await page.goto('/apuestas?borrador=1');
  const enlace = page.getByText(/Con la estimación del .*Local A/);
  await expect(enlace).toBeVisible();
  await page.getByRole('button', { name: 'Desde un partido' }).click();
  // El mismo partido de la estimación: el enlace sigue valiendo.
  await elegirPartido(page).selectOption('nhl|e2e|A');
  await expect(enlace).toBeVisible();
  await elegirPartido(page).selectOption('nhl|e2e|B');
  await expect(enlace).toHaveCount(0);
  await page.getByRole('button', { name: /^Local B/ }).click();
  await page.getByLabel('Cantidad').fill('5');
  await page.getByRole('button', { name: 'Registrar apuesta', exact: true }).click();
  await expect.poll(() => enviadas.length).toBe(1);
  expect(enviadas[0]).toMatchObject({ snapshot_id: null, match_key: 'nhl|e2e|B', event: 'Partido B', commence_time: HORA_B });
});

test('24-dic: escribir otro partido a mano sobre una estimación no guarda la apuesta atada al primero', async ({ page }) => {
  const enviadas = await formulario(page, (r) => r.fulfill({ status: 201, json: { id: 1 } }), { 'predictor.borradorApuesta': BORRADOR });
  await page.goto('/apuestas?borrador=1');
  const enlace = page.getByText(/Con la estimación del .*Local A/);
  await expect(enlace).toBeVisible();
  const hora = page.getByLabel(/^Hora del partido/);
  await expect(hora).not.toHaveValue('');
  await page.getByLabel('Partido o evento').fill('Otro partido a mano');
  await expect(enlace).toHaveCount(0);
  await expect(hora, 'ni su hora').toHaveValue('');
  // Volver al nombre del partido devuelve el enlace: no se había quitado, es que no era suyo.
  await page.getByLabel('Partido o evento').fill('Partido A');
  await expect(enlace).toBeVisible();
  await page.getByLabel('Partido o evento').fill('Otro partido a mano');
  await page.getByLabel('Selección').fill('Otro local');
  await page.getByLabel(/^Cuota/).fill('1,85');
  await page.getByLabel('Cantidad').fill('5');
  await page.getByRole('button', { name: 'Registrar apuesta', exact: true }).click();
  await expect.poll(() => enviadas.length).toBe(1);
  expect(enviadas[0]).toMatchObject({ snapshot_id: null, match_key: null, model_prob: null, league: null, commence_time: null, event: 'Otro partido a mano' });
});

test('24-dic: un error de un campo que no está a la vista sale junto al botón, traducido', async ({ page }) => {
  const errors = [
    { field: 'snapshot_id', code: 'apuesta.enlace-otro-partido', message: 'La estimación es de otro partido.' },
    { field: 'model_prob', code: 'apuesta.probabilidad-rango', message: 'La probabilidad va entre 0 y 1.' },
    { field: 'odds', code: 'apuesta.cuota-minima', message: 'La cuota decimal tiene que ser mayor que 1 (ej. 1.85).' },
  ];
  await formulario(page, (r) => r.fulfill({ status: 400, json: { errors } }), { 'predictor.borradorApuesta': BORRADOR, 'predictor.idioma': 'en' });
  await page.goto('/apuestas?borrador=1');
  await page.getByRole('button', { name: 'Record bet', exact: true }).click();
  const avisos = page.getByRole('alert');
  await expect(avisos.filter({ hasText: 'The linked estimate is from another match.' })).toBeVisible();
  await expect(avisos.filter({ hasText: 'The probability goes from 0 to 1.' })).toBeVisible();
  // El de la cuota tiene su campo: sale debajo de él, una sola vez.
  await expect(page.getByText(/Decimal odds must be/)).toHaveCount(1);
  await expect(avisos.filter({ hasText: /Decimal odds must be/ })).toHaveCount(0);
});

test('24-dic: desde un partido de la lista, un error del deporte (sin campo a la vista) también se dice', async ({ page }) => {
  await formulario(page, (r) => r.fulfill({ status: 400, json: { errors: [{ field: 'sport', code: 'apuesta.falta-deporte', message: 'Falta el deporte.' }] } }));
  await page.goto('/apuestas');
  await page.getByRole('button', { name: '+ Registrar apuesta' }).click();
  await elegirPartido(page).selectOption('nhl|e2e|B');
  await page.getByRole('button', { name: 'Registrar apuesta', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Falta el deporte.' })).toBeVisible();
});

test('24-dic: tras «Cancelar», una apuesta nueva no sale con el partido del borrador', async ({ page }) => {
  await formulario(page, (r) => r.abort(), { 'predictor.borradorApuesta': BORRADOR });
  await page.goto('/apuestas?borrador=1');
  await expect(page.getByLabel('Partido o evento')).toHaveValue('Partido A');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.getByRole('button', { name: '+ Registrar apuesta' }).click();
  await page.getByRole('button', { name: 'A mano' }).click();
  await expect(page.getByLabel('Partido o evento')).toHaveValue('');
  await expect(page.getByText(/Con la estimación del/)).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// 3 y 4. La lista de Mis apuestas
// ---------------------------------------------------------------------------
const HOY = new Date().toISOString().slice(0, 10);
const apuesta = (id: number, sport: string): Json => ({ id, created_at: `${HOY}T09:00:00.000Z`, placed_on: HOY, sport, league: null, event: `Evento Sintético ${id}`, market: 'moneyline', selection: 'A', odds: 2, stake: 10, status: 'pending', payout: null, currency: 'EUR', settled_at: null, notes: null, model_prob: null, market_prob: null, match_key: null, tags: [], snapshotId: null, estimacion: null, payoutGross: null, profit: null, risked: 10, withModel: null });
const TODAS = [apuesta(1, 'nhl'), apuesta(2, 'tennis')];
const deporte = (r: Route) => new URL(r.request().url()).searchParams.get('sport');

async function lista(page: Page, alPedir: (r: Route, sport: string | null) => Promise<boolean> = async () => false): Promise<string[]> {
  const errores: string[] = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await preparar(page);
  const grupo = (key: string, n: number) => ({ key, bets: n, settled: 0, staked: 10 * n, risked: 0, profit: 0, roi: null, wins: 0, losses: 0, hitRate: null });
  await page.route('**/api/bets?*', async (r) => {
    if (await alPedir(r, deporte(r))) return;
    await r.fulfill({ json: { bets: TODAS.filter((b) => !deporte(r) || b.sport === deporte(r)) } });
  });
  // Siempre los dos deportes: las pastillas siguen a la vista con cualquiera de ellos puesto.
  await page.route('**/api/bets/summary?*', (r) =>
    r.fulfill({ json: { moneda: 'EUR', monedas: [{ moneda: 'EUR', apuestas: 2 }], totals: grupo('total', 2), pending: { bets: 2, staked: 20 }, bySport: [grupo('nhl', 1), grupo('tennis', 1)], byMarket: [], daily: [], cumulative: [], modelAgreement: null, best: null, worst: null, longestWinStreak: 0, longestLoseStreak: 0 } }));
  await page.goto('/apuestas');
  await expect(page.getByText('Evento Sintético 1')).toBeVisible();
  await expect(page.getByText('Evento Sintético 2')).toBeVisible();
  return errores;
}

/** La fila de una apuesta: el antepasado más cercano de su partido que ya tiene sus botones. */
const fila = (page: Page, id: number) => page.getByText(`Evento Sintético ${id}`).locator('xpath=ancestor::div[.//button][1]');
const pastilla = (page: Page, nombre: RegExp) => page.getByRole('button', { name: nombre }).first();

test('24-dic: al editar, cambiar de partido suelta su clave, su probabilidad y su estimación; cambiar de selección, la probabilidad', async ({ page }) => {
  await preparar(page);
  const cambios: Json[] = [];
  const guardada = { ...apuesta(1, 'football'), event: 'Boca vs Aldosivi', selection: 'Boca', match_key: 'argentina|boc|ald', model_prob: 0.54, market_prob: 0.4, snapshotId: 7, commence_time: HORA_A };
  await page.route((u) => u.pathname === '/api/bets', (r) => r.fulfill({ json: { bets: [guardada] } }));
  await page.route(/\/api\/bets\/1$/, (r) => {
    cambios.push(r.request().postDataJSON() as Json);
    return r.fulfill({ json: guardada });
  });
  await page.goto('/apuestas');
  const editar = async (campo: string, texto: string) => {
    await page.getByRole('button', { name: 'Editar', exact: true }).first().click();
    await page.getByLabel(campo).fill(texto);
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
  };
  await editar('Selección', 'Aldosivi');
  await expect.poll(() => cambios.length).toBe(1);
  expect(cambios[0]).toMatchObject({ match_key: 'argentina|boc|ald', snapshot_id: 7, model_prob: null, market_prob: null });
  expect(cambios[0]).not.toHaveProperty('commence_time');
  await editar('Partido o evento', 'River vs Racing');
  await expect.poll(() => cambios.length).toBe(2);
  expect(cambios[1]).toMatchObject({ event: 'River vs Racing', match_key: null, snapshot_id: null, model_prob: null, commence_time: null });
});

test('24-dic: «Editar» en otra apuesta con el formulario abierto carga esa, y no la pisa con la primera', async ({ page }) => {
  await preparar(page);
  const cambios: { url: string; cuerpo: Json }[] = [];
  await page.route((u) => u.pathname === '/api/bets', (r) => r.fulfill({ json: { bets: [{ ...apuesta(1, 'nhl'), stake: 10 }, { ...apuesta(2, 'nhl'), stake: 100 }] } }));
  await page.route(/\/api\/bets\/\d+$/, (r) => {
    cambios.push({ url: new URL(r.request().url()).pathname, cuerpo: r.request().postDataJSON() as Json });
    return r.fulfill({ json: apuesta(2, 'nhl') });
  });
  await page.goto('/apuestas');
  await fila(page, 1).getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(page.getByLabel('Partido o evento')).toHaveValue('Evento Sintético 1');
  await fila(page, 2).getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(page.getByLabel('Partido o evento')).toHaveValue('Evento Sintético 2');
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
  await expect.poll(() => cambios.length).toBe(1);
  expect(cambios[0]).toMatchObject({ url: '/api/bets/2', cuerpo: { event: 'Evento Sintético 2', stake: '100' } });
});

test('24-dic: «Cashout» pide lo que devolvieron, y se guarda', async ({ page }) => {
  await preparar(page);
  const cambios: Json[] = [];
  await page.route((u) => u.pathname === '/api/bets', (r) => r.fulfill({ json: { bets: [apuesta(1, 'nhl')] } }));
  await page.route(/\/api\/bets\/1$/, (r) => {
    const c = r.request().postDataJSON() as Json;
    cambios.push(c);
    return c.payout == null ? r.fulfill({ status: 400, json: { errors: [{ field: 'payout', code: 'apuesta.cashout-sin-importe', message: 'x' }] } }) : r.fulfill({ json: apuesta(1, 'nhl') });
  });
  await page.goto('/apuestas');
  await fila(page, 1).getByRole('button', { name: 'Cashout', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
  await expect(page.getByText('Un cashout necesita el importe que te devolvieron.')).toHaveCount(1);
  await page.getByLabel('Importe que te devolvieron').fill('7,5');
  await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
  await expect(page.getByLabel('Importe que te devolvieron')).toHaveCount(0);
  expect(cambios.at(-1)).toMatchObject({ status: 'cashout', payout: '7,5' });
  // Y «Editar» a secas no lo pide ni toca el estado.
  await fila(page, 1).getByRole('button', { name: 'Editar', exact: true }).click();
  await expect(page.getByLabel('Importe que te devolvieron')).toHaveCount(0);
});

test('24-dic: al volver a la lista tras escribir otro a mano, la apuesta es del partido que se ve y de «ganador»', async ({ page }) => {
  const enviadas = await formulario(page, (r) => r.fulfill({ status: 201, json: { id: 1 } }), { 'predictor.borradorApuesta': JSON.stringify({ ...JSON.parse(BORRADOR), market: 'other' }) });
  await page.goto('/apuestas?borrador=1');
  await page.getByRole('button', { name: 'Desde un partido' }).click();
  await elegirPartido(page).selectOption('nhl|e2e|B');
  await page.getByRole('button', { name: 'A mano' }).click();
  await page.getByLabel('Partido o evento').fill('Otro partido a mano');
  await page.getByRole('button', { name: 'Desde un partido' }).click();
  await page.getByRole('button', { name: /^Local B/ }).click();
  await page.getByLabel('Cantidad').fill('5');
  await page.getByRole('button', { name: 'Registrar apuesta', exact: true }).click();
  await expect.poll(() => enviadas.length).toBe(1);
  expect(enviadas[0]).toMatchObject({ event: 'Partido B', selection: 'Local B', market: 'moneyline', match_key: 'nhl|e2e|B', model_prob: 0.55, market_prob: 0.54, commence_time: HORA_B });
});

test('24-dic: si una apuesta no se puede liquidar, su fila dice por qué, y al conseguirlo se quita', async ({ page }) => {
  const errores = await lista(page);
  let respuesta: (r: Route) => Promise<void> = (r) => r.fulfill({ status: 500, json: { error: 'Error interno del servidor' } });
  await page.route(/\/api\/bets\/1$/, (r) => respuesta(r));
  const boton = fila(page, 1).getByRole('button', { name: 'Ganada', exact: true });
  await boton.click();
  await expect(fila(page, 1).getByRole('alert')).toHaveText('No se pudo guardar el cambio: Error interno del servidor');
  await expect(fila(page, 2).getByRole('alert')).toHaveCount(0);
  // Sin respuesta (el servicio está reiniciando): se dice en el idioma de la pantalla.
  respuesta = (r) => r.abort();
  await boton.click();
  await expect(fila(page, 1).getByRole('alert')).toHaveText('No se pudo guardar el cambio: sin conexión con el servidor');
  respuesta = (r) => r.fulfill({ json: { ...TODAS[0], status: 'won' } });
  await boton.click();
  await expect(fila(page, 1).getByRole('alert')).toHaveCount(0);
  expect(errores).toEqual([]);
});

test('24-dic: si una apuesta no se puede borrar, su fila dice por qué', async ({ page }) => {
  const errores = await lista(page);
  await page.route(/\/api\/bets\/2$/, (r) => r.fulfill({ status: 404, json: { error: 'no existe esa apuesta' } }));
  page.on('dialog', (d) => void d.accept());
  await fila(page, 2).getByRole('button', { name: 'Borrar', exact: true }).click();
  await expect(fila(page, 2).getByRole('alert')).toHaveText('No se pudo borrar: no existe esa apuesta');
  await expect(fila(page, 1).getByRole('alert')).toHaveCount(0);
  expect(errores).toEqual([]);
});

for (const falla of [false, true]) {
  test(`24-dic: en Mis apuestas, el filtro anterior que ${falla ? 'falla' : 'contesta'} tarde no pisa al elegido`, async ({ page }) => {
    const { espera, soltar } = retener();
    const terminada = page.waitForEvent(falla ? 'requestfailed' : 'requestfinished', (r) => r.url().includes('/api/bets?sport=nhl'));
    await lista(page, async (r, sport) => {
      if (sport !== 'nhl') return false;
      await espera;
      if (!falla) return false;
      await r.abort();
      return true;
    });
    await pastilla(page, /^NHL/).click();
    await pastilla(page, /^Tenis/).click();
    await expect(page.getByText('Evento Sintético 1')).toHaveCount(0);
    await expect(page.getByText('Evento Sintético 2')).toBeVisible();
    soltar();
    await terminada;
    // Dos fotogramas: lo que la respuesta fuera a escribir ya está escrito.
    await page.evaluate(() => new Promise((ok) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(ok)), 100)));
    await expect(page.getByText('Evento Sintético 1')).toHaveCount(0);
    await expect(page.getByText('Evento Sintético 2')).toBeVisible();
  });
}

test('24-dic: liquidar y cambiar de filtro antes de que conteste no vuelve al filtro anterior', async ({ page }) => {
  const { espera, soltar } = retener();
  await lista(page);
  await page.route(/\/api\/bets\/1$/, async (r) => {
    await espera;
    await r.fulfill({ json: { ...TODAS[0], status: 'won' } });
  });
  await fila(page, 1).getByRole('button', { name: 'Ganada', exact: true }).click();
  await pastilla(page, /^Tenis/).click();
  await expect(page.getByText('Evento Sintético 1')).toHaveCount(0);
  const releida = page.waitForEvent('requestfinished', (r) => /\/api\/bets\?/.test(r.url()));
  soltar();
  await releida;
  await page.evaluate(() => new Promise((ok) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(ok)), 100)));
  await expect(page.getByText('Evento Sintético 1')).toHaveCount(0);
  await expect(page.getByText('Evento Sintético 2')).toBeVisible();
});
