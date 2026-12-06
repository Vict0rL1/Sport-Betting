// Propuesta 7 del 30-nov: el panel del favorito. Cada partido, una vez: la probabilidad que se le dio
// al favorito (la más alta) y si ganó. Los empates exactos en lo más alto no tienen favorito y se
// cuentan aparte. Solo describe: sin pruebas ni veredicto (revisión de quant-reviewer).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { calibracion, Z_CRITICO } from './calibracion.ts';
import type { PrediccionEnVivo } from './live.ts';

let antes: string | undefined;
beforeEach(() => {
  antes = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Europe/Madrid';
});
afterEach(() => {
  if (antes == null) delete process.env.APP_TIMEZONE;
  else process.env.APP_TIMEZONE = antes;
});

let id = 0;
function partido(p: number[], y: number, o: Partial<PrediccionEnVivo> = {}): PrediccionEnVivo {
  return { p, y, mercado: null, version: 'v1', cuando: '2026-10-10T18:00:00Z', liga: 'L', matchKey: `f${id++}`, evaluacion: 'final', ...o };
}
const fuente = (xs: PrediccionEnVivo[]) => () => ({ xs, excluidas: [] });

test('binario: el favorito es el lado con más probabilidad, se mire desde el local o desde el visitante', () => {
  const xs = [
    ...Array.from({ length: 70 }, (_, i) => partido([0.7, 0.3], i < 49 ? 0 : 1)), // local favorito al 70 %: gana 49
    ...Array.from({ length: 70 }, (_, i) => partido([0.3, 0.7], i < 49 ? 1 : 0)), // visitante favorito al 70 %: gana 49
    partido([0.5, 0.5], 0), // sin favorito
  ];
  const c = calibracion('nhl', {}, fuente(xs));
  const f = c.favorito!;
  assert.equal(f.clase, 'favorito');
  assert.equal(f.n, 140, 'cada partido una vez; el 50-50 fuera');
  assert.equal(f.empates, 1);
  assert.equal(f.conjunto.citlZ, null, 'sin pruebas');
  assert.equal(f.conjunto.spiegelhalterZ, null);
  const c7 = f.cubetas[7];
  assert.equal(c7.n, 140);
  assert.ok(Math.abs(c7.observada! - 0.7) < 1e-12, 'el favorito al 70 % ganó el 70 %');
  assert.equal(f.conjunto.veredicto, 'sin-prueba');
  assert.equal(c.umbrales.zCritico, Z_CRITICO.binario, 'el umbral de los paneles de siempre no cambia');
  // Los paneles de siempre no cambian por tener al lado el del favorito.
  assert.equal(c.paneles.length, 1);
  assert.equal(c.paneles[0].n, 141);
});

test('fútbol: el favorito puede ser el empate, y un favorito sobrado que pierde se ve', () => {
  const xs = [
    ...Array.from({ length: 120 }, (_, i) => partido([0.8, 0.12, 0.08], i < 60 ? 0 : 2)), // dijo 80 %, ganó la mitad
    partido([0.3, 0.4, 0.3], 1), // el empate es el favorito y pasa
    partido([0.4, 0.2, 0.4], 0), // empate en lo más alto: sin favorito
  ];
  const c = calibracion('football', {}, fuente(xs));
  const f = c.favorito!;
  assert.equal(f.n, 121);
  assert.equal(f.empates, 1);
  assert.equal(f.cubetas[4].n, 1, 'el empate favorito al 40 %');
  assert.equal(f.cubetas[4].observada, null, 'menos de 30: no se dibuja');
  assert.equal(f.cubetas[8].n, 120);
  assert.equal(f.conjunto.veredicto, 'sin-prueba', 'no da veredicto…');
  assert.ok(Math.abs(f.conjunto.predichaMedia! - 0.796) < 0.01 && Math.abs(f.conjunto.observada! - 61 / 121) < 1e-12, '…pero lo dicho y lo pasado se ven');
  assert.equal(c.paneles.length, 3, 'los tres de siempre siguen');
});

test('sin partidos o con la zona mal escrita: no hay panel del favorito que enseñar', () => {
  assert.equal(calibracion('nhl', {}, fuente([])).favorito?.n ?? 0, 0);
  process.env.APP_TIMEZONE = 'Marte/Olympus';
  assert.equal(calibracion('nhl', { desde: '2026-10-01' }, fuente([partido([0.6, 0.4], 0)])).favorito, null);
});
