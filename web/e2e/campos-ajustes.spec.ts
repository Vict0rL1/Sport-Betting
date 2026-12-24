// Revisión del 24-dic: los campos que viven en la URL (búsqueda y fechas de Partidos y Archivo), los
// formularios de Ajustes cuando el servidor dice que no, y las filas de un filtro que ya no es el
// elegido. Datos SINTÉTICOS servidos desde aquí; los ajustes también, para no cambiar los del
// servidor que comparten los demás e2e.
import { test, expect, type Locator, type Page } from '@playwright/test';

const ZONA = 'Europe/Madrid';
test.use({ timezoneId: ZONA, locale: 'es-ES', serviceWorkers: 'block' });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
});

const EN_TRES_HORAS = new Date(Date.now() + 3 * 3_600_000).toISOString();
const fila = (id: string, local: string, visitante: string) => ({
  sport: 'nhl',
  id,
  matchKey: `nhl|e2e|${id}`,
  liga: { id: 'nhl', nombre: 'NHL' },
  torneo: null,
  cuando: EN_TRES_HORAS,
  empezado: false,
  local: { nombre: local, id: `${id}-l` },
  visitante: { nombre: visitante, id: `${id}-v` },
  sede: 'local',
  mercado: { id: 'resultado', resultados: ['local', 'visitante'], excluyentes: true, prorroga: 'incluida' },
  prediccion: { probs: [0.62, 0.38], capturadaEn: new Date().toISOString(), version: 'nhl-sintetica', fuente: 'registro' },
  sinPrediccion: null,
  cuotas: null,
  origen: 'real',
});
const FILAS = [fila('1', 'Toronto Sintético', 'Boston Sintético'), fila('2', 'Eagles Sintético', 'Lakers Sintético')];

/** Sirve la lista de Partidos y apunta qué días se han pedido (null = próximos). */
async function servirPartidos(page: Page): Promise<(string | null)[]> {
  const dias: (string | null)[] = [];
  await page.route('**/api/partidos?*', (r) => {
    dias.push(new URL(r.request().url()).searchParams.get('dia'));
    const porDeporte = ['football', 'basketball', 'baseball', 'nfl', 'nhl', 'ufc', 'tennis'].map((sport) => ({ sport, filas: sport === 'nhl' ? FILAS.length : 0, error: null }));
    return r.fulfill({ json: { generado: new Date().toISOString(), desde: EN_TRES_HORAS, hasta: EN_TRES_HORAS, filas: FILAS, cuarentena: { n: 0, ejemplos: [] }, duplicados: 0, porDeporte } });
  });
  return dias;
}

/** Pone el foco en el primer trozo de la fecha (día o mes, según el navegador) y teclea. */
async function teclearFecha(page: Page, campo: Locator, teclas: string): Promise<void> {
  const caja = (await campo.boundingBox())!;
  await page.mouse.click(caja.x + 14, caja.y + caja.height / 2);
  await page.keyboard.type(teclas, { delay: 120 });
}
const historial = (page: Page) => page.evaluate(() => history.length);

test.describe('Búsqueda', () => {
  test('Partidos: corregir en medio del texto no manda el cursor al final', async ({ page }) => {
    await servirPartidos(page);
    await page.goto('/partidos');
    await expect(page.getByRole('link', { name: /Toronto Sintético/ })).toBeVisible();
    const caja = page.getByRole('searchbox');
    await caja.fill('egles');
    await expect(page).toHaveURL(/q=egles/);
    await caja.evaluate((e: HTMLInputElement) => e.setSelectionRange(1, 1));
    await page.keyboard.type('a', { delay: 80 });
    await expect(page).toHaveURL(/q=eagles/);
    expect(await caja.evaluate((e: HTMLInputElement) => [e.value, e.selectionStart])).toEqual(['eagles', 2]);
    // Y varias letras seguidas al principio caen donde se escriben, no repartidas.
    await caja.evaluate((e: HTMLInputElement) => e.setSelectionRange(0, 0));
    await page.keyboard.type('xyz', { delay: 80 });
    await expect(page).toHaveURL(/q=xyzeagles/);
    await expect(caja).toHaveValue('xyzeagles');
  });

  test('Partidos: la caja sigue a la URL cuando el texto cambia por otro lado (etiqueta, quitar filtros, atrás)', async ({ page }) => {
    await servirPartidos(page);
    await page.goto('/partidos');
    const caja = page.getByRole('searchbox');
    await caja.pressSequentially('eagles', { delay: 30 });
    await expect(page).toHaveURL(/q=eagles/);
    await expect(page.getByRole('link', { name: /Toronto Sintético/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Quitar filtro:.*eagles/ }).click();
    await expect(caja).toHaveValue('');
    await expect(page.getByRole('link', { name: /Toronto Sintético/ })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/q=eagles/);
    await expect(caja).toHaveValue('eagles');
    await page.getByRole('button', { name: 'Quitar filtros' }).first().click();
    await expect(caja).toHaveValue('');
    await expect(page).not.toHaveURL(/q=/);
  });

  test('Partidos: lo escrito justo antes de tocar otro filtro no se pierde, ni vuelve después de quitarlo', async ({ page }) => {
    await servirPartidos(page);
    await page.goto('/partidos?deporte=nhl');
    const caja = page.getByRole('searchbox');
    // Sin esperar a que el texto llegue a la URL.
    await caja.pressSequentially('eagles', { delay: 10 });
    await page.getByRole('button', { name: 'Mañana', exact: true }).click();
    await expect(page).toHaveURL(/dia=manana/);
    await expect(page).toHaveURL(/q=eagles/);
    await expect(page).toHaveURL(/deporte=nhl/);
    await caja.pressSequentially('x', { delay: 10 });
    await page.getByRole('button', { name: 'Quitar filtros' }).first().click();
    await page.waitForTimeout(500);
    await expect(caja).toHaveValue('');
    expect(new URL(page.url()).search).toBe('?dia=manana');
    // Y aunque la búsqueda aún no hubiera llegado a la URL ni una vez (revisión de la interfaz).
    await page.goto('/partidos?deporte=nhl');
    await caja.pressSequentially('zz', { delay: 10 });
    await page.getByRole('button', { name: 'Quitar filtros' }).first().click();
    await page.waitForTimeout(500);
    await expect(caja).toHaveValue('');
    expect(new URL(page.url()).search).toBe('');
  });

  test('Archivo: al quitar el filtro de la URL la caja se vacía, y al escribir se conserva el resto', async ({ page }) => {
    await page.goto('/confianza/archivo?q=eagles');
    const caja = page.getByRole('searchbox');
    await expect(caja).toHaveValue('eagles');
    await page.getByTestId('subnav').getByRole('link', { name: 'Archivo' }).click();
    await expect(page).not.toHaveURL(/q=/);
    await expect(caja).toHaveValue('');
    await caja.pressSequentially('lakers', { delay: 10 });
    await page.getByLabel('Resultado').selectOption('pendiente');
    await expect(page).toHaveURL(/q=lakers/);
    await expect(page).toHaveURL(/resultado=pendiente/);
  });
});

test.describe('Fechas', () => {
  // 12/12: vale igual en los navegadores que piden antes el día y en los que piden antes el mes.
  test('Partidos: una fecha tecleada entera se aplica una vez, sin pedir los años a medias', async ({ page }) => {
    const dias = await servirPartidos(page);
    await page.goto('/partidos');
    await expect(page.getByRole('link', { name: /Toronto Sintético/ })).toBeVisible();
    const antes = await historial(page);
    const campo = page.locator('main input[type=date]');
    await teclearFecha(page, campo, '12122026');
    await expect(page).toHaveURL(/dia=2026-12-12/);
    await expect(campo).toHaveValue('2026-12-12');
    expect(dias.filter((d) => d != null)).toEqual(['2026-12-12']);
    expect((await historial(page)) - antes).toBe(1);
    // «Atrás» deshace la fecha, también en el campo.
    await page.goBack();
    await expect(page).not.toHaveURL(/dia=/);
    await expect(campo).toHaveValue('');
  });

  for (const cual of ['Desde', 'Hasta'] as const) {
    test(`Archivo: «${cual}» se puede teclear`, async ({ page }) => {
      const pedidas: string[] = [];
      page.on('request', (r) => r.url().includes('/api/archivo?') && pedidas.push(new URL(r.url()).searchParams.get(cual.toLowerCase()) ?? ''));
      await page.goto('/confianza/archivo');
      await expect(page.getByTestId('resumen-archivo')).toBeVisible();
      const campo = page.getByLabel(cual, { exact: true });
      await teclearFecha(page, campo, '12122026');
      await expect(page).toHaveURL(new RegExp(`${cual.toLowerCase()}=2026-12-12`));
      await expect(campo).toHaveValue('2026-12-12');
      expect(pedidas.filter((x) => x && x !== '2026-12-12')).toEqual([]);
    });
  }

  test('Partidos: elegir un día de golpe (calendario) se aplica al momento, y vaciarlo quita la fecha', async ({ page }) => {
    await servirPartidos(page);
    await page.goto('/partidos');
    const campo = page.locator('main input[type=date]');
    await campo.fill('2026-12-20');
    await expect(page).toHaveURL(/dia=2026-12-20/);
    await expect(campo).toBeFocused();
    await campo.fill('');
    await campo.blur();
    await expect(page).not.toHaveURL(/dia=/);
  });

  test('Partidos: corregir a mano el día y el mes de una fecha puesta es un solo paso, no uno por cifra', async ({ page }) => {
    const dias = await servirPartidos(page);
    await page.goto('/partidos?dia=2026-12-12');
    await expect(page.getByRole('link', { name: /Toronto Sintético/ })).toBeVisible();
    dias.length = 0;
    const antes = await historial(page);
    const campo = page.locator('main input[type=date]');
    await teclearFecha(page, campo, '1111');
    await expect(page).toHaveURL(/dia=2026-11-11/);
    await expect(campo).toHaveValue('2026-11-11');
    await expect.poll(() => dias).toEqual(['2026-11-11']); // la petición sale después de cambiar la dirección
    expect((await historial(page)) - antes).toBe(1);
    // Con Intro también vale, y sigue siendo un paso.
    await teclearFecha(page, campo, '1010');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/dia=2026-10-10/);
    expect((await historial(page)) - antes).toBe(2);
  });

  test('Partidos: borrar la fecha en el calendario vale al momento, y tocar un deporte enseguida no la trae de vuelta', async ({ page }) => {
    await servirPartidos(page);
    await page.goto('/partidos?dia=2026-12-12');
    const campo = page.locator('main input[type=date]');
    await expect(campo).toHaveValue('2026-12-12');
    await campo.fill('');
    await expect(page).not.toHaveURL(/dia=/);
    await page.getByRole('group', { name: 'Deporte' }).getByRole('button', { name: /NHL/ }).click();
    await expect(page).toHaveURL(/deporte=nhl/);
    await expect(page).not.toHaveURL(/dia=/);
    await expect(campo).toHaveValue('');
  });

  test('Partidos: un año de dos cifras no se aplica, y el campo lo dice en vez de vaciarse', async ({ page }) => {
    const dias = await servirPartidos(page);
    await page.goto('/partidos');
    const campo = page.locator('main input[type=date]');
    await teclearFecha(page, campo, '121226');
    await page.keyboard.press('Enter');
    await expect(campo).toHaveValue('0026-12-12');
    await expect(campo).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert').filter({ hasText: 'cuatro cifras' })).toHaveCount(1);
    expect(dias.filter((d) => d != null)).toEqual([]);
    // Al elegir otra fecha por otro lado, el campo se pone al día y deja de protestar.
    await page.getByRole('button', { name: 'Mañana', exact: true }).click();
    await expect(page).toHaveURL(/dia=manana/);
    await expect(campo).not.toHaveValue('0026-12-12');
    await expect(campo).not.toHaveAttribute('aria-invalid', 'true');
  });
});

// ---- Ajustes ----
type Json = Record<string, unknown>;
/** /api/ajustes con memoria propia. `fallo` decide qué contesta el siguiente PUT (null = guarda). */
async function servirAjustes(page: Page, inicial: Json = {}) {
  const estado = {
    ajustes: { deportesOcultos: [], tema: 'auto', idioma: 'es', bancoPersonal: null, recorridoVisto: true, silencio: null, ...inicial } as Json,
    fallo: null as null | 'sin-red' | { status: number; error: string },
  };
  await page.route('**/api/ajustes', (r) => {
    if (r.request().method() !== 'PUT') return r.fulfill({ json: { ajustes: estado.ajustes, idiomaNavegador: 'es' } });
    if (estado.fallo === 'sin-red') return r.abort();
    if (estado.fallo) return r.fulfill({ status: estado.fallo.status, json: { error: estado.fallo.error } });
    estado.ajustes = { ...estado.ajustes, ...(r.request().postDataJSON() as Json) };
    return r.fulfill({ json: { ajustes: estado.ajustes, idiomaNavegador: 'es' } });
  });
  return estado;
}
const seccion = (page: Page, titulo: string) => page.locator('section').filter({ has: page.getByRole('heading', { name: titulo, exact: true }) });

test.describe('Ajustes', () => {
  test('Política: un valor rechazado deja el formulario y lo escrito, con el motivo encima', async ({ page }) => {
    await servirAjustes(page);
    await page.goto('/ajustes');
    const s = seccion(page, 'Política de apuestas');
    const kelly = s.getByLabel('Fracción de Kelly');
    await expect(kelly).toBeVisible();
    const campos = await s.locator('input').count();
    await kelly.fill('0,3');
    await s.getByLabel('Pérdida máxima diaria').fill('0,07');
    await s.getByRole('button', { name: /^Revisar/ }).click();
    // Lo rechaza el servidor de verdad (0,3 no está medida): no se crea ninguna versión.
    await page.getByRole('dialog').getByRole('button', { name: 'Aplicar' }).click();
    await expect(s.getByRole('alert')).toContainText(/No se aplicó: .*kellyFraction/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(s.locator('input')).toHaveCount(campos);
    await expect(kelly).toHaveValue('0,3');
    await expect(s.getByLabel('Pérdida máxima diaria')).toHaveValue('0,07');
  });

  test('Política: sin conexión el diálogo se cierra, lo dice y se puede volver a intentar', async ({ page }) => {
    await servirAjustes(page);
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(e.message));
    let sinRed = false;
    await page.route('**/api/policy', (r) => (sinRed ? r.abort() : r.continue()));
    await page.goto('/ajustes');
    const s = seccion(page, 'Política de apuestas');
    await s.getByLabel('Fracción de Kelly').fill('0,3');
    sinRed = true;
    await s.getByRole('button', { name: /^Revisar/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Aplicar' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(s.getByRole('alert')).toContainText('No se aplicó: sin conexión con el servidor');
    await expect(s.getByLabel('Fracción de Kelly')).toHaveValue('0,3');
    await s.getByRole('button', { name: /^Revisar/ }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Aplicar' })).toBeEnabled();
    expect(errores).toEqual([]);
  });

  test('Política: si no se puede leer, lo dice y «Reintentar» la trae', async ({ page }) => {
    await servirAjustes(page);
    let caida = true;
    await page.route('**/api/policy', (r) => (caida ? r.fulfill({ status: 500, json: { error: 'caído' } }) : r.continue()));
    await page.goto('/ajustes');
    const s = seccion(page, 'Política de apuestas');
    await expect(s.getByRole('alert')).toContainText('No se pudo leer la política.');
    caida = false;
    await s.getByRole('button', { name: 'Reintentar' }).click();
    await expect(s.getByLabel('Fracción de Kelly')).toBeVisible();
    await expect(s.getByRole('alert')).toHaveCount(0);
  });

  test('Ocultar un deporte lo quita de la navegación al momento, y si no se guarda no', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const servidor = await servirAjustes(page);
    await page.goto('/ajustes');
    const enNav = page.locator('aside').getByRole('tab', { name: 'Tenis' });
    const boton = seccion(page, 'Deportes visibles').getByRole('button', { name: 'Tenis' });
    await expect(enNav).toBeVisible();
    servidor.fallo = { status: 500, error: 'disco lleno' };
    await boton.click();
    await expect(page.getByRole('alert').filter({ hasText: 'disco lleno' })).toBeVisible();
    await expect(enNav).toBeVisible();
    servidor.fallo = null;
    await boton.click();
    await expect(boton).toHaveAttribute('aria-pressed', 'false');
    await expect(enNav).toHaveCount(0);
    await boton.click();
    await expect(enNav).toBeVisible();
  });

  test('Horas de silencio: «Guardado.» solo si se guardó; si no, el motivo junto al botón', async ({ page }) => {
    const servidor = await servirAjustes(page);
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(e.message));
    await page.goto('/ajustes');
    const s = seccion(page, 'Notificaciones');
    await s.getByLabel('Activar las horas de silencio').check();
    const guardar = s.getByRole('button', { name: 'Guardar las horas de silencio' });
    servidor.fallo = { status: 400, error: 'silencio: desde y hasta en HH:MM' };
    await guardar.click();
    await expect(s.getByRole('alert')).toContainText('No se guardó: silencio: desde y hasta en HH:MM');
    await expect(s.getByText('Guardado.', { exact: true })).toHaveCount(0);
    servidor.fallo = 'sin-red';
    await guardar.click();
    await expect(s.getByRole('alert')).toContainText('No se guardó: sin conexión con el servidor');
    await expect(s.getByText('Guardado.', { exact: true })).toHaveCount(0);
    servidor.fallo = null;
    await guardar.click();
    await expect(s.getByText('Guardado.', { exact: true })).toBeVisible();
    await expect(s.getByRole('alert')).toHaveCount(0);
    expect(errores).toEqual([]);
  });

  test('Banco personal: si no se guarda, el importe escrito sigue en el campo', async ({ page }) => {
    const servidor = await servirAjustes(page, { bancoPersonal: 100 });
    await page.goto('/ajustes');
    const s = seccion(page, 'Banco personal');
    const campo = s.getByLabel('Banco personal');
    await expect(campo).toHaveValue('100');
    const aplicar = async () => {
      await s.getByRole('button', { name: 'Cambiar' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Aplicar' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };
    await campo.fill('750,5');
    servidor.fallo = { status: 500, error: 'disco lleno' };
    await aplicar();
    await expect(page.getByRole('alert').filter({ hasText: 'No se guardó: disco lleno' })).toBeVisible();
    await expect(campo).toHaveValue('750,5');
    servidor.fallo = null;
    await aplicar();
    await expect(campo).toHaveValue('750,5');
    // Ya no es un borrador: sin tocarlo, no hay nada que cambiar.
    await expect(s.getByRole('button', { name: 'Cambiar' })).toBeDisabled();
  });
});

test('Líneas: si el filtro nuevo falla no se quedan debajo las filas del anterior; mientras carga, no parpadea', async ({ page }) => {
  const mercado = (sport: string, partido: string) => ({ eventId: `e-${sport}`, sport, league: sport, market: 'h2h', partido, cuando: null, eventoId: null, selecciones: [], margenMejor: null, margenConsenso: null, surebet: false, observado: null, detalleSurebet: null });
  let soltar: () => void = () => undefined;
  await page.route(/\/api\/odds\/lineas(\?.*)?$/, async (r) => {
    const sport = new URL(r.request().url()).searchParams.get('sport');
    if (sport === 'tennis') return r.fulfill({ status: 500, json: { error: 'fallo de prueba' } });
    if (sport === 'nhl') await new Promise<void>((ok) => (soltar = ok));
    return r.fulfill({ json: { generado: new Date().toISOString(), ventanaHoras: 48, eventos: 1, nota: '', mercados: [mercado(sport ?? 'nfl', sport === 'nhl' ? 'Partido NHL Sintético' : 'Partido NFL Sintético')] } });
  });
  await page.goto('/apuestas/lineas');
  const lista = page.getByTestId('lista-lineas');
  await expect(lista).toContainText('Partido NFL Sintético');
  await page.locator('main').getByRole('button', { name: 'NHL', exact: true }).click();
  await page.waitForTimeout(300);
  await expect(lista, 'mientras llega lo nuevo la lista no se vacía').toContainText('Partido NFL Sintético');
  soltar();
  await expect(lista).toContainText('Partido NHL Sintético');
  await page.locator('main').getByRole('button', { name: 'Tenis', exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('fallo de prueba');
  await expect(lista).not.toContainText('Sintético');
});

test('Archivo y Bandeja: si el filtro nuevo falla, los desplegables siguen diciendo lo que está puesto', async ({ page }) => {
  let caido = false;
  const o = (r: import('@playwright/test').Route, json: unknown) => (caido ? r.fulfill({ status: 500, json: { error: 'fallo de prueba' } }) : r.fulfill({ json }));
  await page.route('**/api/archivo?*', (r) => o(r, { filas: [], total: 0, pagina: 1, porPagina: 50, resumen: { resueltas: 0, aciertos: 0, pendientes: 0, aviso: { nivel: 'ok', texto: null }, noPrepartido: 0 }, ligas: [{ sport: 'nhl', liga: 'nhl' }] }));
  await page.route(/\/api\/bandeja\?limite=\d+.*/, (r) => o(r, { avisos: [], noLeidas: 0, tipos: [{ tipo: 'informe', n: 2 }], hayMas: false }));
  await page.goto('/confianza/archivo');
  await page.getByLabel('Liga', { exact: true }).selectOption('nhl');
  await expect(page).toHaveURL(/liga=nhl/);
  caido = true;
  await page.getByLabel('Resultado').selectOption('acierto');
  await expect(page.locator('main').getByRole('alert')).toContainText('fallo de prueba');
  await expect(page.getByLabel('Liga', { exact: true })).toHaveValue('nhl');

  caido = false;
  await page.goto('/bandeja');
  await expect(page.getByText('fallo de prueba')).toHaveCount(0);
  await page.getByLabel('Tipo', { exact: true }).selectOption('informe');
  caido = true;
  await page.getByLabel('Deporte', { exact: true }).selectOption('nhl');
  await expect(page.locator('main').getByRole('alert')).toContainText('fallo de prueba');
  await expect(page.getByLabel('Tipo', { exact: true })).toHaveValue('informe');
});

test('Bandeja: si falla «Más», se quedan los avisos que ya se leían, y «Reintentar» los trae', async ({ page }) => {
  let caido = true;
  const aviso = (id: number) => ({ id, tipo: 'informe', titulo: `Aviso ${id}`, texto: '', sport: null, url: null, created_at: '2026-12-24T10:00:00Z', leida_at: '2026-12-24T10:00:00Z' });
  await page.route(/\/api\/bandeja\?limite=\d+.*/, (r) => {
    const limite = Number(new URL(r.request().url()).searchParams.get('limite'));
    if (limite > 50 && caido) return r.fulfill({ status: 500, json: { error: 'fallo de prueba' } });
    return r.fulfill({ json: { avisos: Array.from({ length: limite > 50 ? 60 : 50 }, (_, i) => aviso(i + 1)), noLeidas: 0, tipos: [{ tipo: 'informe', n: 60 }], hayMas: limite <= 50 } });
  });
  await page.goto('/bandeja');
  await expect(page.getByText('Aviso 50', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver más' }).click();
  const alerta = page.locator('main').getByRole('alert');
  await expect(alerta).toContainText('fallo de prueba');
  await expect(page.getByText('Aviso 50', { exact: true })).toBeVisible();
  caido = false;
  await alerta.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('Aviso 60', { exact: true })).toBeVisible();
  await expect(alerta).toHaveCount(0);
});
