import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparEnlaces } from './enlaces.ts';
import { fechaCorta } from './format.ts';

test('las parejas de la misma liga y jornada salen en una sola línea; las del mismo partido, cada una', () => {
  const g = agruparEnlaces([{ a: 'x', b: 'y', rho: 0.56 }, { a: 'p', b: 'q', rho: 0.0047 }, { a: 'p', b: 'r', rho: 0.0047 }, { a: 'q', b: 'r', rho: 0.0047 }], 0.0047);
  assert.deepEqual(g.map((x) => [x.mismaJornada, x.pares.length]), [[false, 1], [true, 3]]);
  assert.deepEqual(agruparEnlaces([], 0.0047), []);
});

test('un día de calendario se lee como fecha, en su idioma, y no se mueve con la zona', () => {
  assert.equal(fechaCorta('20251110', 'es'), '10 nov 2025');
  assert.match(fechaCorta('2025-11-10', 'en'), /Nov 10, 2025|10 Nov 2025/);
  assert.equal(fechaCorta(null), '');
  assert.equal(fechaCorta('pronto'), 'pronto');
});
