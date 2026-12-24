// useJson (24-dic): las filas del filtro anterior se quedaban debajo del nuevo si su petición fallaba.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datosVisibles } from './usarJson.ts';

const nfl = { url: '/api/odds/lineas?sport=nfl', datos: ['Eagles'] };

test('si la dirección nueva falla, los datos de la anterior no se enseñan como suyos', () => {
  assert.equal(datosVisibles(nfl, '/api/odds/lineas?sport=tennis', 'HTTP 500'), null);
});

test('mientras la nueva carga se ven los de antes (la página no se vacía ni salta)', () => {
  assert.equal(datosVisibles(nfl, '/api/odds/lineas?sport=tennis', null), nfl.datos);
});

test('recargar la misma dirección y fallar conserva lo último leído; sin leer nada, nada', () => {
  assert.equal(datosVisibles(nfl, nfl.url, 'HTTP 500'), nfl.datos);
  assert.equal(datosVisibles(null, nfl.url, null), null);
});
