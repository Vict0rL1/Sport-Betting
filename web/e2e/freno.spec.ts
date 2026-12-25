// 25-dic: el banco de papel no apuesta en un deporte cuyo modelo es peor que las cuotas de cierre (el fútbol y la
// NFL). Donde la pantalla decía que se apostaría, lo dice. Todo simulado: ni red ni libro mayor.
import fs from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

test.use({ timezoneId: 'Europe/Madrid', serviceWorkers: 'block' });

const NO_APUESTA = /el banco de papel no apuesta en este deporte: su modelo acierta menos que las cuotas de cierre/;

async function preparar(page: Page): Promise<void> {
  await page.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname), (r) => r.abort());
  await page.addInitScript(() => localStorage.setItem('predictor.recorrido', '1'));
}

const manana = new Date(Date.now() + 86_400_000).toISOString();
const pick = (sport: string, sinBanco: boolean) => ({
  sport, liga: sport === 'football' ? 'epl' : 'nhl', ligaNombre: 'Liga', matchKey: `${sport}|e2e`, eventoId: `${sport}-e2e`, partido: `Local ${sport} vs Visitante`, cuando: manana, local: `Local ${sport}`, visitante: 'Visitante', casa: `Local ${sport}`, fuera: 'Visitante', casaId: null, fueraId: null,
  opciones: [{ nombre: `Local ${sport}`, p: 0.62, cuota: 1.9 }, { nombre: 'Visitante', p: 0.38, cuota: 2.1 }],
  favorito: `Local ${sport}`, probabilidad: 0.62, cuota: 1.9, cuotaJusta: 1.61, ventaja: 0.178, casas: 8, fiabilidad: 'high',
  confianza: { nivel: 'ALTA', calidadDatos: 90, estabilidad: 'ALTA', desacuerdo: 'BAJO', incertidumbrePp: 2, decision: 'BET', motivo: null, evaluadaEn: manana, sinBanco }, historico: null,
});

test('Destacados: en fútbol no dice que se apostaría; en un deporte que sí apuesta, sí', async ({ page }) => {
  await preparar(page);
  await page.route('**/api/top-picks**', (r) => r.fulfill({ json: { horizontes: [24, 48], horas: 48, generado: manana, partidos: [pick('football', true), pick('nhl', false)], sinPrediccion: 0, invalidas: 0, demo: 0 } }));
  await page.goto('/destacados');
  const porQue = page.getByText('Por qué', { exact: false }).locator('visible=true');
  await expect(porQue.first()).toBeVisible();
  for (const d of await page.locator('details').all()) await d.evaluate((x) => ((x as HTMLDetailsElement).open = true));
  await expect(page.getByText(NO_APUESTA)).toHaveCount(1);
  await expect(page.getByText('la capa de confianza lo apostaría')).toHaveCount(1);
});

test('la ficha de un partido con BET lo aclara, y la sugerencia de importe avisa', async ({ page }) => {
  await preparar(page);
  const item = JSON.parse(fs.readFileSync(new URL('./fixtures/football-ficha.json', import.meta.url), 'utf8'));
  item.confianza.decision = { ...item.confianza.decision, decision: 'BET', razones: [], razonesExplicadas: [], seleccion: { indice: 0, nombre: 'Local', p: 0.6, cuota: 1.9, edge: 0.14 }, contrafactual: ['la cuota baja'], contrafactualExplicado: [null], desaparece: 0.05 };
  item.confianza.sinBanco = true;
  // Y una discrepancia con el precio: gris y «Discrepa», no una etiqueta verde de valor.
  item.fixture.source = 'odds-api';
  item.prediction.market = { ...item.prediction.market, verdict: 'value_home' };
  await page.route('**/api/football/fixtures/**', (r) => r.fulfill({ json: item }));
  await page.route('**/api/prematch/**', (r) => r.fulfill({ status: 404, json: { error: 'sin instantáneas' } }));
  await page.route('**/api/odds/casas/**', (r) => r.fulfill({ status: 404, json: { error: 'sin cuotas' } }));
  item.fixture.commence_time = new Date(Date.now() + 22 * 3_600_000).toISOString();
  item.outcome = { ...item.outcome, started: false, result: null };
  await page.goto(`/partido/football/${encodeURIComponent(String(item.fixture.id))}`);
  await expect(page.locator('section[aria-labelledby="ficha-vigente"]')).toBeVisible({ timeout: 15_000 });
  for (let i = 0; i < 20 && !(await page.getByText(NO_APUESTA).count()); i++) await page.locator('section[aria-labelledby="ficha-vigente"] button[aria-expanded="false"]').first().click();
  await expect(page.getByText(NO_APUESTA)).toBeVisible();
  await expect(page.locator('[data-panel="confianza"]').getByText('BET, sin banco')).toBeVisible();
  await expect(page.getByText(/^Discrepa: /)).toHaveCount(1);
  await expect(page.getByText(/^Value: /)).toHaveCount(0);

  const pedidas: string[] = [];
  await page.route('**/api/bets/sugerencia**', (r) => {
    pedidas.push(new URL(r.request().url()).searchParams.get('sport') ?? '');
    return r.fulfill({ json: { fraccion: 0.02, importe: null, nota: 'Nota.', bancoPersonal: null, sinBanco: pedidas.at(-1) === 'football' } });
  });
  await page.route((u) => u.pathname === '/api/bets', (r) => r.fulfill({ json: { bets: [] } }));
  for (const [sport, veces] of [['football', 1], ['nhl', 0]] as const) {
    await page.addInitScript((b) => localStorage.setItem('predictor.borradorApuesta', b), JSON.stringify({ sport, event: 'A vs B', market: 'moneyline', selection: 'A', odds: 1.9, model_prob: 0.6, match_key: `${sport}|x` }));
    await page.goto('/apuestas?borrador=1');
    await expect(page.getByText('Sugerencia de la política')).toBeVisible();
    expect(pedidas.at(-1)).toBe(sport);
    await expect(page.getByText(/El banco de papel no apuesta en él/)).toHaveCount(veces);
  }
});
