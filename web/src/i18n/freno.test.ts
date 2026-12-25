// 25-dic: el fútbol se midió contra las cuotas de cierre y sale peor, pero el panel de fútbol seguía diciendo que
// «nunca se ha medido» y la NFL, que era «el único deporte» que se podía medir. Lo que dicen los textos sale de
// experiments/calibration.json, así que se comprueba contra él.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cargarIngles, tr } from './index';

// El inglés se carga aparte: sin esto, `tr('en', …)` devuelve el español y las comprobaciones no miran nada.
await cargarIngles();

const cal = JSON.parse(fs.readFileSync(new URL('../../../experiments/calibration.json', import.meta.url), 'utf8')) as Record<string, { beatsMarket: boolean | null; nMarket?: number }>;
const MEDIDOS = Object.keys(cal).filter((d) => cal[d].beatsMarket !== null);
const aviso = (idioma: 'es' | 'en', d: string) => tr(idioma, `aviso.${d}` as Parameters<typeof tr>[1]);

test('un deporte medido contra el cierre no dice que no se ha medido ni que faltan cuotas', () => {
  assert.deepEqual([...MEDIDOS].sort(), ['football', 'nfl']);
  for (const d of MEDIDOS) {
    assert.doesNotMatch(aviso('es', d), /se ha medido contra las cuotas de cierre|este archivo no las tiene|No hay cuotas históricas/i, d);
    assert.doesNotMatch(aviso('en', d), /been measured against closing odds|this archive does not have them|no historical/i, d);
  }
});

test('el aviso del fútbol dice que es peor que el cierre, con los partidos de la medida, y que el banco no apuesta', () => {
  const n = cal.football.nMarket ?? 0;
  const es = aviso('es', 'football');
  const en = aviso('en', 'football');
  assert.ok(es.includes(new Intl.NumberFormat('es-ES').format(n)), 'partidos, en español');
  assert.ok(en.includes(new Intl.NumberFormat('en-US').format(n)), 'partidos, en inglés');
  assert.match(es, /acierta menos que las cuotas de cierre.*el banco de papel no apuesta en fútbol/);
  assert.match(en, /less accurate than the closing odds.*the paper bank does not bet on football/);
});

test('en fútbol una discrepancia con el precio no se llama «posible value»', () => {
  assert.doesNotMatch(tr('es', 'explica.futbol.mercado.value'), /value|valor/i);
  assert.doesNotMatch(tr('en', 'explica.futbol.mercado.value'), /value/i);
  const tarjeta = fs.readFileSync(new URL('../components/football/MatchCard.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(tarjeta, /eq\.value/, 'la etiqueta verde de la tarjeta');
  // Y el aviso de la ficha no dice que use las cuotas: el fútbol no se mezcla con el mercado.
  assert.doesNotMatch(tr('es', 'explica.aviso.football'), /odds de mercado/);
  assert.doesNotMatch(tr('en', 'explica.aviso.football'), /market odds/);
});

test('la NFL no se presenta como el único deporte medido contra el cierre', () => {
  assert.doesNotMatch(tr('es', 'nfl.lema'), /único deporte/);
  assert.doesNotMatch(tr('en', 'nfl.lema'), /only sport/);
});

test('la nota de la mezcla apagada no dice que falten cuotas: el fútbol, que es quien la enseña, las tiene', () => {
  assert.doesNotMatch(tr('es', 'explica.postproceso.nota.sinCuotasHistoricas'), /sin cuotas históricas suficientes/);
  assert.doesNotMatch(tr('en', 'explica.postproceso.nota.sinCuotasHistoricas'), /not enough historical odds/);
});

test('el motivo del freno se lee bien en «descartados por …»', () => {
  const fuente = fs.readFileSync(new URL('../../../server/src/staking/calibration.ts', import.meta.url), 'utf8');
  const motivo = /motivo: '([^']+)'/.exec(fuente)?.[1] ?? '';
  assert.equal(tr('es', 'papel.descartadoN', { n: 2, motivo }), '· 2 descartados por modelo peor que la línea de cierre');
});
