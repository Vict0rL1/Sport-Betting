// Revisión independiente del PR 17, fase B: estado guardado veraz (B3), filtros activos visibles
// (B4) y procedencia en cada fila (B5). Datos SINTÉTICOS servidos desde aquí (nombres «Sintético»),
// como en partidos.spec.ts; nada de esto prueba un proveedor real.
import { test, expect, type Page } from '@playwright/test';

const ZONA = 'Europe/Madrid';
test.use({ timezoneId: ZONA, locale: 'es-ES', serviceWorkers: 'block' });

const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function hoyA(h: number, m = 0, dias = 0): string {
  const [y, mes, d] = HOY.split('-').map(Number);
  const aprox = new Date(Date.UTC(y, mes - 1, d + dias, h, m));
  const enMadrid = new Date(aprox.toLocaleString('en-US', { timeZone: ZONA }));
  const enUtc = new Date(aprox.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(aprox.getTime() - (enMadrid.getTime() - enUtc.getTime())).toISOString();
}

type Fila = Record<string, unknown>;
const fila = (over: Fila): Fila => ({
  sport: 'nhl',
  id: 'nhl-1',
  matchKey: 'nhl|e2e|1',
  liga: { id: 'nhl', nombre: 'NHL' },
  torneo: null,
  cuando: hoyA(22),
  empezado: false,
  local: { nombre: 'Toronto Sintético', id: 'TOR' },
  visitante: { nombre: 'Boston Sintético', id: 'BOS' },
  sede: 'local',
  mercado: { id: 'resultado', resultados: ['local', 'visitante'], excluyentes: true, prorroga: 'incluida' },
  prediccion: { probs: [0.62, 0.38], capturadaEn: hoyA(8, 15), version: 'nhl-sintetica-3', fuente: 'instantanea' },
  sinPrediccion: null,
  cuotas: { precios: [1.7, 2.2], completas: true, casas: 6, recibidasEn: hoyA(9), origen: 'casa', antiguas: false },
  origen: 'real',
  fuenteCalendario: 'casa',
  ...over,
});
const FILAS = [
  fila({}),
  fila({ id: 'nhl-2', matchKey: 'nhl|e2e|2', cuando: hoyA(1, 0), empezado: true, local: { nombre: 'Empezado Sintético', id: 'EMP' }, visitante: { nombre: 'Rival Sintético', id: 'RIV' }, cuotas: null, prediccion: { probs: [0.55, 0.45], capturadaEn: hoyA(0, 30), version: null, fuente: 'registro' }, fuenteCalendario: 'calendario' }),
  fila({ sport: 'football', id: 'fb-1', matchKey: 'laliga|a|b|e2e', liga: { id: 'laliga', nombre: 'LaLiga' }, local: { nombre: 'Atlético Sintético', id: 'a' }, visitante: { nombre: 'Betis Sintético', id: 'b' }, mercado: { id: 'resultado', resultados: ['local', 'empate', 'visitante'], excluyentes: true, prorroga: 'no' }, prediccion: { probs: [0.5, 0.25, 0.25], capturadaEn: hoyA(8), version: 'fb-test', fuente: 'instantanea' }, cuotas: null }),
];

function respuesta(filas: Fila[]) {
  const porDeporte = ['football', 'basketball', 'baseball', 'nfl', 'nhl', 'ufc', 'tennis'].map((sport) => ({ sport, filas: filas.filter((f) => f.sport === sport).length, error: null }));
  return { generado: new Date().toISOString(), desde: hoyA(0), hasta: hoyA(0, 0, 7), filas, cuarentena: { n: 0, ejemplos: [] }, duplicados: 0, porDeporte };
}

async function servir(page: Page) {
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  await page.route('**/api/partidos?*', (r) => r.fulfill({ json: respuesta(FILAS) }));
}

const PRE = {
  sport: 'nhl',
  matchKey: 'nhl|e2e|1',
  commence: hoyA(22),
  instantaneas: 2,
  outcomes: ['Toronto Sintético', 'Boston Sintético'],
  horizontes: [],
  cambios: [],
  final: null,
  evaluada: null,
  historial: [
    { id: 101, captured_at: hoyA(7), outcomes: ['Toronto Sintético', 'Boston Sintético'], probs: [0.6, 0.4], model_version: 'nhl-sintetica-3', data_as_of: null, odds_at: null, papel: 'original' },
    { id: 102, captured_at: hoyA(8, 15), outcomes: ['Toronto Sintético', 'Boston Sintético'], probs: [0.62, 0.38], model_version: 'nhl-sintetica-3', data_as_of: null, odds_at: null, papel: 'revision' },
  ],
  entradas: [],
  entradasDe: null,
};

test('B3: si no se puede leer lo guardado, la ficha no dice «Guardar» como si no lo estuviera, y se puede reintentar', async ({ page }) => {
  await servir(page);
  let fallar = true;
  let lecturas = 0;
  await page.route('**/api/guardadas', (r) => {
    if (r.request().method() !== 'GET') return r.continue();
    lecturas++;
    return fallar ? r.fulfill({ status: 500, json: { error: 'caído' } }) : r.fulfill({ json: { guardadas: [{ id: 7, sport: 'nhl', match_key: 'nhl|e2e|1', snapshot_id: 102, guardada_en: hoyA(9), captured_at: hoyA(8, 15), probs: [0.62, 0.38], outcomes: ['Toronto Sintético', 'Boston Sintético'], model_version: 'nhl-sintetica-3' }] } });
  });
  await page.route('**/api/prematch/nhl/*', (r) => r.fulfill({ json: PRE }));
  await page.goto('/partido/nhl/nhl-1?clave=' + encodeURIComponent('nhl|e2e|1'));
  const historial = page.locator('ol').filter({ hasText: 'nhl-sintetica-3' });
  // El aviso, una sola vez (no una por fila), con su «reintentar».
  const aviso = page.getByRole('alert').filter({ hasText: 'No se pudo comprobar qué estimaciones tienes guardadas' });
  await expect(aviso).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Guardar esta estimación$/ })).toHaveCount(0);
  // Una sola lectura para toda la ficha, no una por fila del historial.
  expect(lecturas).toBe(1);
  fallar = false;
  await aviso.getByRole('button', { name: /reintentar/ }).click();
  await expect(historial.getByRole('button', { name: /Guardada/ })).toHaveCount(1);
  await expect(historial.getByRole('button', { name: /^Guardar esta estimación$/ })).toHaveCount(1);
});

test('B3: con «Guardados» puesto y lo guardado sin cargar, Partidos lo dice en vez de enseñar una lista incompleta en silencio', async ({ page }) => {
  await servir(page);
  await page.route('**/api/guardadas', (r) => (r.request().method() === 'GET' ? r.fulfill({ status: 503, json: { error: 'no' } }) : r.continue()));
  await page.goto('/partidos?guardados=1');
  await expect(page.getByText(/No se pudieron cargar tus estimaciones guardadas/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reintentar' }).first()).toBeVisible();
});

test('B4: una competición del enlace se ve como etiqueta que se quita, y el vacío no dice que no hay partidos del deporte', async ({ page }) => {
  await servir(page);
  await page.goto('/partidos?deporte=nhl&liga=khl');
  const chip = page.getByRole('button', { name: /Quitar filtro: competición khl/ });
  await expect(chip).toBeVisible();
  await expect(page.getByText(/No hay partidos de NHL programados/)).toHaveCount(0);
  await expect(page.getByText(/Ningún partido de NHL en la competición khl/)).toBeVisible();
  await chip.click();
  await expect(page).not.toHaveURL(/liga=/);
  await expect(page.getByRole('link', { name: /Toronto Sintético/ })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/liga=khl/);
  await expect(page.getByRole('button', { name: /Quitar filtro: competición khl/ })).toBeVisible();
});

test('B4: con una sola competición la etiqueta también se ve (antes el selector se escondía), y sobrevive al cambio de día', async ({ page }) => {
  await servir(page);
  await page.goto('/partidos?deporte=nhl&liga=nhl');
  await expect(page.getByRole('button', { name: /Quitar filtro: competición NHL/ })).toBeVisible();
  await page.getByRole('button', { name: 'Mañana', exact: true }).click();
  await expect(page).toHaveURL(/dia=manana/);
  await expect(page.getByRole('button', { name: /Quitar filtro: competición NHL/ })).toBeVisible();
});

test('B5: cada fila dice de cuándo es la estimación y, al desplegar, versión, fuente del partido y de las cuotas; un partido empezado no se llama «en directo»', async ({ page }) => {
  await servir(page);
  await page.goto('/partidos?deporte=nhl');
  const fila = page.getByRole('listitem').filter({ hasText: 'Toronto Sintético' });
  // Decisión del propietario (25-nov): la fila dice QUÉ estimación enseña. Partidos enseña la última
  // instantánea; la ficha, la publicación (y dice las dos si se escriben distinto).
  await expect(fila.getByText(/Última estimación, de las 08:15/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Empezado Sintético' }).getByText(/Publicada a las 00:30/)).toBeVisible();
  const detalles = fila.getByRole('button', { name: /Procedencia/ });
  await expect(detalles).toHaveAttribute('aria-expanded', 'false');
  await detalles.focus();
  await page.keyboard.press('Enter');
  await expect(detalles).toHaveAttribute('aria-expanded', 'true');
  await expect(fila.getByText('nhl-sintetica-3')).toBeVisible();
  await expect(fila.getByText(/Casa de apuestas/).first()).toBeVisible();
  await expect(fila.getByText(/6 casas/)).toBeVisible();
  const empezado = page.getByRole('listitem').filter({ hasText: 'Empezado Sintético' });
  await expect(empezado.getByText('Empezado', { exact: true })).toBeVisible();
  await expect(page.getByText(/en directo|en vivo/i)).toHaveCount(0);
  await empezado.getByRole('button', { name: /Procedencia/ }).click();
  await expect(empezado.locator('dt', { hasText: 'Versión del modelo' })).toBeVisible();
  await expect(empezado.locator('dd', { hasText: 'DESCONOCIDO' }).first()).toBeVisible();
  await expect(empezado.getByText(/Sin cuotas/)).toBeVisible();
});

test('C: la densidad compacta se recuerda al recargar, no va en la URL y «Quitar filtros» no la toca', async ({ page }) => {
  await servir(page);
  await page.goto('/partidos?deporte=nhl');
  const grupo = page.getByRole('group', { name: 'Densidad de la lista' });
  await grupo.getByRole('button', { name: 'Compacta' }).click();
  await expect(grupo.getByRole('button', { name: 'Compacta' })).toHaveAttribute('aria-pressed', 'true');
  const fila = page.getByRole('listitem').filter({ hasText: 'Toronto Sintético' });
  await expect(fila).toHaveAttribute('data-densidad', 'compacta');
  await expect(fila.getByText(/Última estimación/)).toHaveCount(0);
  await expect(fila.getByRole('button', { name: /Procedencia/ })).toBeVisible();
  expect(page.url()).not.toContain('densidad');
  await page.getByRole('button', { name: 'Quitar filtros' }).first().click();
  await page.reload();
  await expect(page.getByRole('group', { name: 'Densidad de la lista' }).getByRole('button', { name: 'Compacta' })).toHaveAttribute('aria-pressed', 'true');
});

test('C: si Ajustes no puede leer los interruptores ni los canales, lo dice y deja reintentar (ni «Cargando» eterno ni lista vacía)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  let fallar = true;
  await page.route('**/api/features', (r) => (r.request().method() === 'GET' && fallar ? r.fulfill({ status: 500, json: { error: 'caído' } }) : r.continue()));
  await page.route('**/api/notifications/canales', (r) => (fallar ? r.fulfill({ status: 500, json: { error: 'caído' } }) : r.continue()));
  await page.goto('/ajustes');
  const interruptores = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Interruptores' }) });
  await expect(interruptores.getByRole('alert')).toContainText('No se pudieron cargar');
  const notificaciones = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Notificaciones' }) });
  await expect(notificaciones.getByRole('alert')).toContainText('No se pudieron cargar');
  fallar = false;
  await interruptores.getByRole('button', { name: 'Reintentar' }).click();
  await expect(interruptores.getByRole('alert')).toHaveCount(0);
  await expect(interruptores.locator('li').first()).toBeVisible();
});

test('D1: el historial dice de dónde partió, dónde está, cuánto se movió (pp) y qué versiones intervinieron', async ({ page }) => {
  await servir(page);
  await page.route('**/api/guardadas', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { guardadas: [] } }) : r.continue()));
  await page.route('**/api/prematch/nhl/*', (r) =>
    r.fulfill({
      json: {
        ...PRE,
        historial: [
          { ...PRE.historial[0], model_version: 'nhl-sintetica-2', probs: [0.4, 0.6] },
          { ...PRE.historial[1], probs: [0.62, 0.38] },
        ],
      },
    }),
  );
  await page.goto('/partido/nhl/nhl-1?clave=' + encodeURIComponent('nhl|e2e|1'));
  const h = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Historial' }) });
  await expect(h.getByText(/2 estimaciones/)).toBeVisible();
  await expect(h.getByText(/Toronto Sintético \+22,0 pp/).first()).toBeVisible();
  await expect(h.getByText('(el favorito cambió)')).toBeVisible();
  await expect(h.getByText(/Versiones del modelo: nhl-sintetica-2 → nhl-sintetica-3/)).toBeVisible();
  await expect(h.getByText(/versión nueva: nhl-sintetica-3/)).toBeVisible();
  await expect(h.getByText('última', { exact: true })).toBeVisible();
  // El orden de la ficha: la estimación vigente antes que el historial, y las acciones al final.
  const titulos = await page.locator('main h3').allTextContents();
  const i = (x: string) => titulos.findIndex((y) => y.includes(x));
  expect(i('Historial')).toBeGreaterThan(-1);
  expect(i('Lo que puedes hacer')).toBeGreaterThan(i('Historial'));
});

// La ficha con su tarjeta: `fixtures/nhl-ficha.json` tiene la FORMA de una respuesta real de
// /api/nhl/games/:id, con todos los equipos renombrados a sintéticos. Sus cifras no se comprueban aquí.
async function servirFicha(page: Page) {
  const fs = await import('node:fs');
  const item = JSON.parse(fs.readFileSync(new URL('./fixtures/nhl-ficha.json', import.meta.url), 'utf8'));
  item.game.commence_time = hoyA(22);
  item.prediction.publicada = { en: hoyA(7), actual: [0.6452, 0.3548], difiere: false };
  await page.route('**/api/nhl/games/nhl-1', (r) => r.fulfill({ json: item }));
  await page.route('**/api/prematch/nhl/*', (r) => r.fulfill({ json: PRE }));
  await page.route('**/api/guardadas', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { guardadas: [] } }) : r.continue()));
}

test('Cifra (decisión del 25-nov): la ficha dice la publicada y la última si se escriben distinto; el panel no repite «Abrir partido»', async ({ page }) => {
  await servir(page);
  await servirFicha(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/partidos?deporte=nhl');
  await page.getByRole('link', { name: /Toronto Sintético/ }).first().click();
  const panel = page.getByRole('dialog');
  await expect(panel).toBeVisible();
  // La tarjeta enseña la publicación (64,1 %); Partidos, la última instantánea (62,0 %). Las dos, dichas.
  const nota = panel.locator('[data-vigente]');
  await expect(nota).toHaveAttribute('data-vigente', 'distintas', { timeout: 15_000 });
  await expect(nota).toContainText('Toronto Sintético 64,1 %');
  await expect(nota).toContainText('Toronto Sintético 62,0 %');
  // Dentro del panel ya está «Abrir la página completa»: la tarjeta no repite su «Abrir partido ›».
  await expect(panel.getByRole('link', { name: 'Abrir la página completa' })).toHaveCount(1);
  await expect(panel.getByRole('link', { name: /^Abrir partido/ })).toHaveCount(0);
});

test('D2: en una pantalla ancha el partido se abre en un panel lateral; Escape y «atrás» lo cierran y el foco vuelve a la fila', async ({ page }) => {
  await servir(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/partidos?deporte=nhl');
  const enlace = page.getByRole('link', { name: /Toronto Sintético – Boston Sintético/ });
  await enlace.click();
  const panel = page.getByRole('dialog');
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/panel=nhl%3Anhl-1|panel=nhl:nhl-1/);
  await expect(panel.getByRole('link', { name: 'Abrir la página completa' })).toHaveAttribute('href', /\/partido\/nhl\/nhl-1\?clave=/);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page).not.toHaveURL(/panel=/);
  await expect(enlace).toBeFocused();
  await enlace.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/deporte=nhl/);
  await enlace.click();
  await page.getByRole('dialog').getByRole('link', { name: 'Abrir la página completa' }).click();
  await expect(page).toHaveURL(/\/partido\/nhl\/nhl-1/);
});

test('D2: en el móvil el partido abre la página completa, sin panel', async ({ page }) => {
  await servir(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/partidos?deporte=nhl');
  await page.getByRole('link', { name: /Toronto Sintético – Boston Sintético/ }).click();
  await expect(page).toHaveURL(/\/partido\/nhl\/nhl-1/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('E2: guardar una vista con «hoy», aplicarla, renombrarla y quitarla', async ({ page }) => {
  await servir(page);
  await page.goto('/partidos?deporte=nhl&dia=hoy');
  await page.getByText(/Vistas guardadas \(0\)/).click();
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Hockey de hoy');
  await page.getByRole('button', { name: 'Guardar esta vista' }).click();
  await expect(page.getByText(/Vistas guardadas \(1\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Quitar filtros' }).first().click();
  await expect(page).not.toHaveURL(/deporte=/);
  await page.getByRole('button', { name: 'Hockey de hoy', exact: true }).click();
  await expect(page).toHaveURL(/deporte=nhl/);
  await expect(page).toHaveURL(/dia=hoy/);
  await page.getByRole('button', { name: 'Renombrar la vista Hockey de hoy' }).click();
  await page.getByRole('textbox', { name: 'Nuevo nombre' }).fill('NHL');
  await page.getByRole('button', { name: 'Guardar el nombre' }).click();
  await expect(page.getByRole('button', { name: 'NHL', exact: true })).toBeVisible();
  await page.reload();
  await page.getByText(/Vistas guardadas \(1\)/).click();
  await page.getByRole('button', { name: 'Quitar la vista NHL' }).click();
  await expect(page.getByText(/Vistas guardadas \(0\)/)).toBeVisible();
});

test('E3/E4: «Mis estimaciones guardadas» compara con la última (pp) y deja escribir y borrar una nota', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  let nota: string | null = null;
  const lista = () => ({
    guardadas: [
      { id: 7, sport: 'nhl', match_key: 'nhl|e2e|1', snapshot_id: 101, label: 'x', created_at: hoyA(9), captured_at: hoyA(7), event_id: 'nhl-1', commence_time: hoyA(22), outcomes: ['Toronto Sintético', 'Boston Sintético'], probs: [0.6, 0.4], model_version: 'nhl-sintetica-3', nota, notaEn: nota ? hoyA(10) : null, actual: { snapshot_id: 102, captured_at: hoyA(8, 15), outcomes: ['Toronto Sintético', 'Boston Sintético'], probs: [0.62, 0.38], model_version: 'nhl-sintetica-3' } },
    ],
  });
  await page.route('**/api/guardadas', (r) => r.fulfill({ json: lista() }));
  await page.route('**/api/guardadas/7', (r) => {
    nota = (r.request().postDataJSON() as { nota: string | null }).nota;
    return r.fulfill({ json: lista().guardadas[0] });
  });
  await page.goto('/guardadas');
  await expect(page.getByRole('heading', { name: 'Mis estimaciones guardadas', level: 1 })).toBeVisible();
  await expect(page.getByText(/62,0\s%.*\+2,0 pp \/ −2,0 pp/)).toBeVisible();
  await page.getByRole('button', { name: 'Escribir una nota' }).click();
  await page.getByRole('textbox', { name: /Nota/ }).fill('Mirar al portero');
  await page.getByRole('button', { name: 'Guardar la nota' }).click();
  await expect(page.getByText('Mirar al portero')).toBeVisible();
  expect(nota).toBe('Mirar al portero');
  await page.getByRole('button', { name: 'Cambiar la nota' }).click();
  await page.getByRole('textbox', { name: /Nota/ }).fill('   ');
  await page.getByRole('button', { name: 'Guardar la nota' }).click();
  await expect(page.getByText('Sin nota.')).toBeVisible();
  expect(nota).toBeNull();
});

test('E5: el borrador de la ficha abre el formulario con la estimación enlazada, que se envía o se quita', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem(
      'predictor.borradorApuesta',
      JSON.stringify({ sport: 'nhl', league: 'nhl', event: 'Boston Sintético @ Toronto Sintético', market: 'moneyline', match_key: 'nhl|e2e|1', snapshot_id: 102, estimacion: { captured_at: '2026-11-20T08:15:00Z', outcomes: ['Toronto Sintético', 'Boston Sintético'], probs: [0.62, 0.38], model_version: 'nhl-sintetica-3' } }),
    );
  });
  let enviado: Record<string, unknown> | null = null;
  await page.route('**/api/bets', (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    enviado = r.request().postDataJSON() as Record<string, unknown>;
    return r.fulfill({ status: 201, json: { id: 999 } });
  });
  await page.goto('/apuestas?borrador=1');
  // «62,0 %» con espacio duro (D5), como el resto de porcentajes: `\s` acepta los dos.
  await expect(page.getByText(/Con la estimación del .*Toronto Sintético 62,0\s%/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Selección' }).fill('Toronto Sintético');
  await page.getByRole('textbox', { name: 'Cuota (decimal)' }).fill('1,8');
  await page.getByRole('textbox', { name: 'Cantidad' }).fill('10');
  await page.getByRole('button', { name: 'Registrar apuesta', exact: true }).click();
  await expect.poll(() => enviado?.snapshot_id).toBe(102);
  expect(enviado?.match_key).toBe('nhl|e2e|1');
});

test('F2: en Mis apuestas, el deporte elegido sigue a la vista (y se quita), y se filtra abiertas o liquidadas', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  const apuesta = (id: number, sport: string, status: string) => ({ id, created_at: hoyA(9), placed_on: HOY, sport, league: null, event: `Evento Sintético ${id}`, market: 'moneyline', selection: 'A', odds: 2, stake: 10, status, payout: null, currency: 'EUR', settled_at: null, notes: null, model_prob: null, market_prob: null, match_key: null, tags: [], snapshot_id: null, snapshotId: null, estimacion: null, payoutGross: status === 'won' ? 20 : null, profit: status === 'won' ? 10 : null, risked: 10, withModel: null });
  const todas = [apuesta(1, 'nhl', 'pending'), apuesta(2, 'nhl', 'won'), apuesta(3, 'football', 'pending')];
  const grupo = (key: string, n: number) => ({ key, bets: n, settled: 0, staked: 10 * n, risked: 0, profit: 0, roi: null, wins: 0, losses: 0, hitRate: null });
  await page.route('**/api/bets?*', (r) => {
    const sport = new URL(r.request().url()).searchParams.get('sport');
    return r.fulfill({ json: { bets: todas.filter((b) => !sport || b.sport === sport) } });
  });
  await page.route('**/api/bets/summary?*', (r) => {
    const sport = new URL(r.request().url()).searchParams.get('sport');
    const bySport = sport ? [grupo(sport, todas.filter((b) => b.sport === sport).length)] : [grupo('nhl', 2), grupo('football', 1)];
    return r.fulfill({ json: { moneda: 'EUR', monedas: [{ moneda: 'EUR', apuestas: 3 }], totals: grupo('total', 3), pending: { bets: 2, staked: 20 }, bySport, byMarket: [], daily: [], cumulative: [], modelAgreement: null, best: null, worst: null, longestWinStreak: 0, longestLoseStreak: 0 } });
  });
  await page.goto('/apuestas');
  await page.getByRole('button', { name: /^NHL/ }).first().click();
  // Con el filtro puesto, las pastillas siguen ahí para verlo y quitarlo.
  await expect(page.getByRole('button', { name: /^Todos/ })).toBeVisible();
  await expect(page.getByText('Evento Sintético 3')).toHaveCount(0);
  await page.getByRole('group', { name: 'Abiertas o liquidadas' }).getByRole('button', { name: /^Liquidadas/ }).click();
  await expect(page.getByText('Evento Sintético 2')).toBeVisible();
  await expect(page.getByText('Evento Sintético 1')).toHaveCount(0);
  // Quitar el deporte vuelve a todos (con «Liquidadas» aún puesto: el 2 sigue, el 1 y el 3 no).
  await page.getByRole('button', { name: /^Todos/ }).click();
  await expect(page.getByText('Evento Sintético 2')).toBeVisible();
  await page.getByRole('group', { name: 'Abiertas o liquidadas' }).getByRole('button', { name: /^Abiertas/ }).click();
  await expect(page.getByText('Evento Sintético 3')).toBeVisible();
});

test('G1: «¿Acertó?» pide los días en la zona elegida en Ajustes, no en la del navegador', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.zona', 'America/New_York');
  });
  const pedidas: string[] = [];
  page.on('request', (r) => r.url().includes('/api/recent-results') && pedidas.push(r.url()));
  await page.goto('/confianza');
  await expect.poll(() => pedidas.length).toBeGreaterThan(0);
  expect(new URL(pedidas[0]).searchParams.get('zona')).toBe('America/New_York');
});

for (const ancho of [390, 320]) {
  test(`ui-tester 7: a ${ancho} px el desplegable del estado cabe en la pantalla y no crea desplazamiento horizontal`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
    await page.setViewportSize({ width: ancho, height: 800 });
    await page.goto('/partidos');
    await page.getByTestId('status-pill').last().click();
    const dialogo = page.getByRole('dialog');
    await expect(dialogo).toBeVisible();
    const caja = (await dialogo.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(ancho);
    const sobra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sobra).toBe(0);
  });
}

test('F1: una fila «registrada antes» de «¿Acertó?» abre su ficha; una reconstruida no tiene enlace', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.today.open', '1');
    localStorage.setItem('predictor.today.view', 'resultados');
  });
  const dia = new Date().toISOString().slice(0, 10);
  const clave = 'atp|9001|9002|20261120';
  await page.route('**/api/recent-results*', async (r) => {
    const res = await r.fetch();
    const j = (await res.json()) as { resultados: unknown[] };
    j.resultados.unshift(
      { deporte: 'Tenis', liga: 'atp', dia, cuando: `${dia}T15:00:00Z`, partido: 'Jugadora Enlace vs Rival Enlace', casa: 'Jugadora Enlace', fuera: 'Rival Enlace', casaId: '9001', fueraId: '9002', favorito: 'Jugadora Enlace', probabilidad: 0.64, ganador: 'Rival Enlace', acerto: false, origen: 'en vivo', evaluacion: 'final', sport: 'tennis', matchKey: clave },
      { deporte: 'Tenis', liga: 'atp', dia, cuando: null, partido: 'Sin Registro vs Otra', casa: 'Sin Registro', fuera: 'Otra', casaId: null, fueraId: null, favorito: 'Sin Registro', probabilidad: 0.55, ganador: 'Otra', acerto: false, origen: 'reconstruida', sport: 'tennis', matchKey: null },
    );
    await r.fulfill({ response: res, json: j });
  });
  await page.route('**/api/resultado/tennis/**', (r) =>
    r.fulfill({ json: { casa: 'Jugadora Enlace', fuera: 'Rival Enlace', cuando: `${dia}T15:00:00Z`, probabilidades: [0.64, 0.36], resuelto: true, resultado: 'fuera', marcador: null, probabilidadDada: 0.64, acerto: false } }),
  );
  await page.goto('/confianza');
  const enlace = page.getByRole('link', { name: /Jugadora Enlace vs Rival Enlace/ });
  await expect(enlace).toBeVisible();
  expect(await enlace.getAttribute('href')).toBe(`/partido/tennis/${encodeURIComponent(clave)}?clave=${encodeURIComponent(clave)}`);
  await expect(page.locator('li', { hasText: 'Sin Registro' }).getByRole('link')).toHaveCount(0);
  await enlace.click();
  await expect(page).toHaveURL(/\/partido\/tennis\//);
  await expect(page.getByText('El partido ya no está en la lista de próximos')).toBeVisible();
});

test('G2: en inglés, las descripciones de interruptores y trabajos de Ajustes salen en inglés', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.idioma', 'en');
  });
  await page.goto('/ajustes');
  await expect(page.getByText('Global search (Ctrl/Cmd+K) for teams, players, matches, leagues and pages.')).toBeVisible();
  await expect(page.getByText('Búsqueda global (Ctrl/Cmd+K)')).toHaveCount(0);
});

// Propuesta 7 del 30-nov: la fila dice qué resultado se espera también a quien no ve la negrita. El
// enlace de la fila tiene nombre propio («Abrir …») y tapaba las cifras para un lector de pantalla.
test('Partidos: el nombre de cada fila dice el resultado más probable y su cifra', async ({ page }) => {
  await servir(page);
  await page.goto('/partidos?deporte=nhl');
  await expect(page.getByRole('link', { name: 'Abrir Toronto Sintético – Boston Sintético. Lo más probable: gana Toronto Sintético, 62,0 %' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Abrir Empezado Sintético – Rival Sintético. Lo más probable: gana Empezado Sintético, 55,0 %' })).toBeVisible();
});

// Propuesta 7 del 30-nov: «Sin mercado» no se repite junto a «sin cuota real · justa …»; con cuota real
// y sin mercado guardado, la insignia sí sale (dicen cosas distintas).
test('Destacados: sin cuota real, «Sin mercado» va en la línea de la cuota y no en una insignia aparte', async ({ page }) => {
  const cuando = hoyA(20);
  const base = {
    deporte: 'Fútbol', sport: 'football', liga: 'laliga', cuando, casaId: null, fueraId: null, fiabilidad: 'medium',
    opciones: [{ nombre: 'Local Sintético', p: 0.6, cuota: null }, { nombre: 'Empate', p: 0.25, cuota: null }, { nombre: 'Visitante Sintético', p: 0.15, cuota: null }],
    favorito: 'Local Sintético', probabilidad: 0.6, cuotaJusta: 1 / 0.6, historico: null,
    confianza: { nivel: 'MEDIA', calidadDatos: 80, estabilidad: 'ALTA', desacuerdo: 'BAJO', incertidumbrePp: 3, decision: 'SIN MERCADO', motivo: null, evaluadaEn: cuando },
  };
  const partidos = [
    { ...base, matchKey: 'sin-cuota', eventoId: 'sin-cuota', partido: 'Local Sintético vs Visitante Sintético', casa: 'Local Sintético', fuera: 'Visitante Sintético', cuota: null, ventaja: null, casas: 0 },
    { ...base, matchKey: 'con-cuota', eventoId: 'con-cuota', partido: 'Otro Local Sintético vs Otro Visitante Sintético', casa: 'Otro Local Sintético', fuera: 'Otro Visitante Sintético', favorito: 'Otro Local Sintético', cuota: 1.8, ventaja: 0.6 * 1.8 - 1, casas: 1 },
  ];
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  await page.route('**/api/top-picks**', (r) => r.fulfill({ json: { horizontes: [24, 48], horas: 48, generado: cuando, partidos, sinPrediccion: 0, invalidas: 0, demo: 0 } }));
  await page.goto('/destacados');
  const sinCuota = page.locator('article', { hasText: 'Visitante Sintético' }).filter({ hasNotText: 'Otro' });
  const conCuota = page.locator('article', { hasText: 'Otro Local Sintético' });
  await expect(sinCuota.getByText(/sin cuota real · justa 1,67/)).toBeVisible();
  await expect(sinCuota.getByText(/sin cuota real/)).toHaveAttribute('title', /.+/);
  await expect(sinCuota.getByTestId('insignia-confianza').getByText('Sin mercado')).toHaveCount(0);
  await expect(conCuota.getByTestId('insignia-confianza').getByText('Sin mercado')).toBeVisible();
});

// Propuesta 7 del 30-nov: la hora del partido en una apuesta personal se escribe en tu zona, viaja como
// instante y la lista la enseña. La API está simulada aquí: no se escribe en el libro mayor de los e2e.
test('Mis apuestas: la hora del partido se escribe en tu zona y la lista la enseña', async ({ page }) => {
  const lista: Record<string, unknown>[] = [];
  let enviada: Record<string, unknown> | null = null;
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.zona', 'Europe/Madrid');
  });
  await page.route((u) => u.pathname === '/api/bets', async (r) => {
    if (r.request().method() === 'POST') {
      enviada = r.request().postDataJSON();
      const bet = { id: 1, created_at: new Date().toISOString(), placed_on: '2026-12-01', sport: 'nfl', league: null, event: enviada!.event, market: 'moneyline', selection: enviada!.selection, odds: 2, stake: 10, status: 'pending', payout: null, currency: 'EUR', settled_at: null, notes: null, model_prob: null, market_prob: null, match_key: null, tags: [], snapshot_id: null, commence_time: enviada!.commence_time, payoutGross: null, profit: null, risked: 10, withModel: null };
      lista.push(bet);
      return r.fulfill({ status: 201, json: bet });
    }
    return r.fulfill({ json: { bets: lista } });
  });
  await page.goto('/apuestas');
  await page.getByRole('button', { name: '+ Registrar apuesta' }).click();
  await page.getByRole('button', { name: 'A mano' }).click();
  await page.getByLabel('Partido o evento').fill('Local Sintético vs Visitante Sintético');
  await page.getByLabel('Selección').fill('Local Sintético');
  await page.getByLabel('Cuota (decimal)').fill('2');
  await page.getByLabel('Cantidad').fill('10');
  await page.getByLabel('Hora del partido (opcional)').fill('2026-12-06T21:00');
  await expect(page.getByText('En tu zona (Europe/Madrid).', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Registrar apuesta', exact: true }).click();
  await expect.poll(() => enviada?.commence_time).toBe('2026-12-06T20:00:00.000Z');
  await expect(page.getByText(/^Partido: .*6.*dic.*21:00/)).toBeVisible();
});

// ui-tester (1-dic): con una hora que no existe (el salto de primavera) salía el error, pero el botón se
// quedaba en «Guardando…» y desactivado, también después de corregir la hora. Tiene que poder reenviarse.
test('Mis apuestas: tras una hora que no existe, el botón vuelve y la apuesta se puede enviar', async ({ page }) => {
  let enviada: Record<string, unknown> | null = null;
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.zona', 'Europe/Madrid');
  });
  await page.route((u) => u.pathname === '/api/bets', async (r) => {
    if (r.request().method() === 'POST') {
      enviada = r.request().postDataJSON();
      return r.fulfill({ status: 201, json: { id: 1 } });
    }
    return r.fulfill({ json: { bets: [] } });
  });
  await page.goto('/apuestas');
  await page.getByRole('button', { name: '+ Registrar apuesta' }).click();
  await page.getByRole('button', { name: 'A mano' }).click();
  await page.getByLabel('Partido o evento').fill('Local Sintético vs Visitante Sintético');
  await page.getByLabel('Selección').fill('Local Sintético');
  await page.getByLabel('Cuota (decimal)').fill('2');
  await page.getByLabel('Cantidad').fill('10');
  // El 28 de marzo de 2027 en Madrid se pasa de las 02:00 a las 03:00: las 02:30 no existen.
  await page.getByLabel('Hora del partido (opcional)').fill('2027-03-28T02:30');
  const enviar = page.getByRole('button', { name: 'Registrar apuesta', exact: true });
  await enviar.click();
  await expect(page.getByText('Esa hora no existe en tu zona', { exact: false })).toBeVisible();
  expect(enviada, 'no se envía nada').toBeNull();
  await expect(enviar).toBeEnabled();
  await page.getByLabel('Hora del partido (opcional)').fill('2027-03-28T04:30');
  await enviar.click();
  await expect.poll(() => enviada?.commence_time).toBe('2027-03-28T02:30:00.000Z');
});

// ui-tester (1-dic): en inglés, el banco de papel sin apuestas decía su motivo en español. El motivo viaja
// ahora como código; con el servidor de los e2e (sin cuotas reales) es el de «sin cuotas reales».
test('Mis apuestas en inglés: el motivo del banco de papel sale en inglés', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.idioma', 'en');
  });
  await page.goto('/apuestas');
  await expect(page.getByText('There is no match with REAL ODDS ahead.', { exact: false })).toBeVisible();
  await expect(page.getByText('CUOTAS REALES', { exact: false })).toHaveCount(0);
});

// 4-dic: Destacados solo enseñaba NHL y NFL y no decía por qué faltaban los demás. Cada deporte que no
// sale lo dice: solo demostración (con la causa de sus cuotas), sin predicción, sin partidos o sin datos.
test('Destacados: cada deporte que no sale dice por qué, en español y en inglés', async ({ page }) => {
  const cuando = hoyA(20);
  const nhl = {
    deporte: 'NHL', sport: 'nhl', liga: 'nhl', cuando, casaId: null, fueraId: null, fiabilidad: 'medium',
    opciones: [{ nombre: 'Local Sintético', p: 0.6, cuota: null }, { nombre: 'Visitante Sintético', p: 0.4, cuota: null }],
    favorito: 'Local Sintético', probabilidad: 0.6, cuotaJusta: 1 / 0.6, historico: null, confianza: null,
    matchKey: 'n1', eventoId: 'n1', partido: 'Visitante Sintético @ Local Sintético', casa: 'Local Sintético', fuera: 'Visitante Sintético', cuota: null, ventaja: null, casas: 0,
  };
  const d = (sport: string, o: Record<string, unknown> = {}) => ({ sport, incluidos: 0, sinPrediccion: 0, invalidas: 0, demo: 0, motivoCuotas: null, sinDatos: false, ...o });
  const porDeporte = [
    d('football', { demo: 12, motivoCuotas: 'presupuesto' }),
    d('basketball', { sinPrediccion: 3 }),
    d('baseball', { demo: 4 }),
    d('nfl'),
    d('tennis', { demo: 2, motivoCuotas: 'sin_ligas' }),
    d('nhl', { incluidos: 1 }),
    d('ufc', { sinDatos: true }),
  ];
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  await page.route('**/api/top-picks**', (r) => r.fulfill({ json: { horizontes: [24, 48, 168], horas: 48, generado: cuando, partidos: [nhl], sinPrediccion: 3, invalidas: 0, demo: 18, porDeporte } }));
  await page.goto('/destacados');
  const caja = page.getByTestId('deportes-ausentes');
  await expect(caja.getByRole('heading', { name: 'Deportes que no salen aquí' })).toBeVisible();
  await expect(caja.getByRole('listitem')).toHaveCount(6);
  await expect(caja.getByRole('listitem').filter({ hasText: 'Fútbol' })).toContainText('Solo partidos de demostración (12). La app se frenó sola para repartir el plan de peticiones del mes');
  await expect(caja.getByRole('listitem').filter({ hasText: 'Baloncesto' })).toContainText('3 partidos aún sin predicción: el servidor los predice cada 15 minutos.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'Béisbol' })).toContainText('Solo partidos de demostración (4). Sin causa registrada.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'NFL' })).toContainText('Ningún partido en las próximas 48 h.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'Tenis' })).toContainText('El proveedor no ofrece ninguna de las competiciones configuradas ahora mismo.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'UFC' })).toContainText('Todavía no hay datos de este deporte.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'NHL' })).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem('predictor.idioma', 'en'));
  await page.reload();
  await expect(caja.getByRole('heading', { name: 'Sports not shown here' })).toBeVisible();
  await expect(caja.getByRole('listitem').filter({ hasText: 'Basketball' })).toContainText('3 games without a prediction yet: the server predicts them every 15 minutes.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'NFL' })).toContainText('No games in the next 48 h.');
  await expect(caja.getByText(/demostración|Ningún|Todavía/)).toHaveCount(0);
});

test('Destacados: con un servidor de antes (sin el desglose por deporte), no sale la caja', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  await page.route('**/api/top-picks**', (r) => r.fulfill({ json: { horizontes: [24, 48, 168], horas: 48, generado: hoyA(20), partidos: [], sinPrediccion: 0, invalidas: 0, demo: 5 } }));
  await page.goto('/destacados');
  await expect(page.getByText('de demostración no entran', { exact: false })).toBeVisible();
  await expect(page.getByTestId('deportes-ausentes')).toHaveCount(0);
});

// ui-tester (4-dic): en inglés, la nota de «Mi selección» salía en español (era la frase del servidor).
test('Destacados en inglés: la nota de «Mi selección» sale en inglés', async ({ page }) => {
  const cuando = hoyA(20);
  const pick = (id: string, liga: string) => ({
    deporte: 'NHL', sport: 'nhl', liga, cuando, casaId: null, fueraId: null, fiabilidad: 'medium',
    opciones: [{ nombre: `Local ${id} Sintético`, p: 0.6, cuota: 1.8 }, { nombre: `Visitante ${id} Sintético`, p: 0.4, cuota: 2.2 }],
    favorito: `Local ${id} Sintético`, probabilidad: 0.6, cuotaJusta: 1 / 0.6, historico: null, confianza: null,
    matchKey: `n${id}`, eventoId: `n${id}`, partido: `Visitante ${id} Sintético @ Local ${id} Sintético`, casa: `Local ${id} Sintético`, fuera: `Visitante ${id} Sintético`, cuota: 1.8, ventaja: 0.08, casas: 3,
  });
  await page.addInitScript(() => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.idioma', 'en');
  });
  await page.route('**/api/top-picks**', (r) => r.fulfill({ json: { horizontes: [24, 48, 168], horas: 48, generado: cuando, partidos: [pick('1', 'nhl'), pick('2', 'ahl')], sinPrediccion: 0, invalidas: 0, demo: 0 } }));
  await page.goto('/destacados');
  const anadir = page.getByRole('button', { name: 'Add to my selection' });
  await anadir.first().click();
  await anadir.first().click();
  const panel = page.locator('#mi-seleccion');
  await expect(panel.getByText(/^Approximation:/)).toBeVisible();
  await expect(panel.getByText(/Aproximación/)).toHaveCount(0);
});

// quant-reviewer (4-dic): de un deporte cuyos partidos llegan con las cuotas, sin filas y con causa, no se
// puede decir «ningún partido»: no se sabe. Con calendario propio (NFL, NHL), sí.
test('Destacados: sin cuotas, de la UFC no se dice «ningún partido», se dice que no se sabe', async ({ page }) => {
  const d = (sport: string, o: Record<string, unknown> = {}) => ({ sport, incluidos: 0, sinPrediccion: 0, invalidas: 0, demo: 0, motivoCuotas: 'sin_clave', sinDatos: false, calendario: false, ...o });
  const porDeporte = [d('ufc'), d('nhl', { calendario: true }), d('tennis', { motivoCuotas: null })];
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
  await page.route('**/api/top-picks**', (r) => r.fulfill({ json: { horizontes: [24, 48, 168], horas: 48, generado: hoyA(20), partidos: [], sinPrediccion: 0, invalidas: 0, demo: 0, porDeporte } }));
  await page.goto('/destacados');
  const caja = page.getByTestId('deportes-ausentes');
  const ufc = caja.getByRole('listitem').filter({ hasText: 'UFC' });
  await expect(ufc).toContainText('Sus partidos llegan con las cuotas: sin ellas, no se sabe si juega. No hay proveedor de cuotas configurado.');
  await expect(ufc).not.toContainText('Ningún partido');
  await expect(caja.getByRole('listitem').filter({ hasText: 'NHL' })).toContainText('Ningún partido en las próximas 48 h.');
  await expect(caja.getByRole('listitem').filter({ hasText: 'Tenis' })).toContainText('Ningún partido en las próximas 48 h.');
});
