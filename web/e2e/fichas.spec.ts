// La ficha de cada deporte con su tarjeta completa (propuesta 6 del 30-nov). El servidor de los e2e
// arranca sin datos, así que sin esto las tarjetas solo se probaban con datos a mano. Cada
// `fixtures/<deporte>-ficha.json` tiene la FORMA de una respuesta real de la API de su deporte, con
// todos los nombres e ids sustituidos por sintéticos; sus cifras no se comprueban aquí.
import fs from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'Europe/Madrid', serviceWorkers: 'block' });

const DEPORTES = [
  { sport: 'football', api: '/api/football/fixtures/' },
  { sport: 'basketball', api: '/api/basketball/games/' },
  { sport: 'baseball', api: '/api/baseball/games/' },
  { sport: 'nfl', api: '/api/nfl/games/' },
  { sport: 'nhl', api: '/api/nhl/games/' },
  { sport: 'ufc', api: '/api/ufc/fights/' },
  { sport: 'tennis', api: '/api/predictions/' },
] as const;

function cargar(sport: string): { item: Record<string, unknown>; id: string } {
  const item = JSON.parse(fs.readFileSync(new URL(`./fixtures/${sport}-ficha.json`, import.meta.url), 'utf8'));
  const g = (item.game ?? item.fixture ?? item.match ?? item.fight) as Record<string, unknown>;
  // Siempre por venir: la ficha de un partido empezado enseña otras cosas.
  g.commence_time = new Date(Date.now() + 22 * 3_600_000).toISOString();
  if (item.outcome) item.outcome = { ...(item.outcome as object), started: false, result: null };
  return { item, id: String(g.id) };
}

async function servir(page: Page, sport: string, api: string, idioma: 'es' | 'en') {
  const { item, id } = cargar(sport);
  await page.addInitScript((i) => {
    localStorage.setItem('predictor.recorrido', '1');
    localStorage.setItem('predictor.idioma', i);
  }, idioma);
  await page.route(`**${api}${encodeURIComponent(id)}`, (r) => r.fulfill({ json: item }));
  await page.route('**/api/prematch/**', (r) => r.fulfill({ status: 404, json: { error: 'sin instantáneas' } }));
  await page.route('**/api/odds/casas/**', (r) => r.fulfill({ status: 404, json: { error: 'sin cuotas' } }));
  await page.route('**/api/guardadas', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { guardadas: [] } }) : r.continue()));
  return id;
}

// Palabras de función del español que no deberían salir en inglés dentro de la tarjeta. El texto del
// motor de confianza (aún en español, ver «Diferido» del plan) va en otro panel y no se mira aquí.
const ESPANOL = /(?<![\p{L}])(los|las|del|para|según|también|está|aún|sobre|hasta|porque|pero|muy|partidos?|gana|con un|sin|cuotas?|precio|mezcla|queda|ajustad[oa]s?|históricas?|registro|predicciones|entrenamiento|validación|casa|equipo|temporada|fiabilidad|probabilidad|empate|local|visitante)(?![\p{L}])/iu;
const CLAVE_CRUDA = /(?<![\p{L}.])[a-z]{2,}\.[a-z][a-zA-Z]+(\.[a-zA-Z]+)*(?![\p{L}])/u;

for (const { sport, api } of DEPORTES) {
  for (const idioma of ['es', 'en'] as const) {
    for (const ancho of [1280, 320]) {
      test(`ficha de ${sport} en ${idioma} a ${ancho} px: la tarjeta se pinta entera, sin claves, sin desbordar${idioma === 'en' ? ' y sin español' : ''}`, async ({ page }) => {
        const errores: string[] = [];
        page.on('pageerror', (e) => errores.push(e.message));
        await page.setViewportSize({ width: ancho, height: 900 });
        const id = await servir(page, sport, api, idioma);
        await page.goto(`/partido/${sport}/${encodeURIComponent(id)}`);
        const tarjeta = page.locator('section[aria-labelledby="ficha-vigente"]');
        await expect(tarjeta).toBeVisible({ timeout: 15_000 });
        await expect(tarjeta.getByText(/Sintético/).first()).toBeVisible();
        // Lo plegado también («¿Por qué?», el detalle): ahí van el post-proceso, los factores y las notas.
        for (let i = 0; i < 20; i++) {
          const cerrado = tarjeta.locator('button[aria-expanded="false"]').first();
          if (!(await cerrado.count())) break;
          await cerrado.click();
        }
        const texto = (await tarjeta.innerText()).replace(/\s+/g, ' ');
        expect(texto).not.toMatch(/\bundefined\b|\bNaN\b/);
        expect(texto.match(CLAVE_CRUDA)?.[0] ?? null).toBeNull();
        if (idioma === 'en') {
          // El panel de confianza se queda fuera hasta que el motor escriba con códigos (propuesta 3).
          const confianza = (await tarjeta.locator('[data-panel="confianza"]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '));
          let resto = texto;
          for (const c of confianza) resto = resto.replace(c, ' ');
          // Los nombres sintéticos («Local Sintético», «Estadio Sintético»…) son datos, no interfaz.
          resto = resto.replace(/\p{L}+ Sintétic[oa]s?( \d+)?/gu, '');
          const m = resto.match(ESPANOL);
          expect(m ? resto.slice(Math.max(0, m.index! - 60), m.index! + 60) : null).toBeNull();
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        expect(errores).toEqual([]);
      });
    }
  }
}
