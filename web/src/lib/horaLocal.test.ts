// Propuesta 7 del 30-nov: la hora del partido de una apuesta, escrita en la zona elegida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { horaLocalDe, instanteDeHoraLocal } from './zona.ts';

test('ida y vuelta en Madrid, Nueva York y UTC, en invierno y en verano', () => {
  assert.equal(instanteDeHoraLocal('2026-12-06T21:00', 'Europe/Madrid'), '2026-12-06T20:00:00.000Z');
  assert.equal(instanteDeHoraLocal('2026-07-06T21:00', 'Europe/Madrid'), '2026-07-06T19:00:00.000Z');
  assert.equal(instanteDeHoraLocal('2026-12-06T19:30', 'America/New_York'), '2026-12-07T00:30:00.000Z');
  assert.equal(instanteDeHoraLocal('2026-12-06T21:00', 'UTC'), '2026-12-06T21:00:00.000Z');
  for (const [iso, z] of [['2026-12-06T20:00:00.000Z', 'Europe/Madrid'], ['2026-03-29T00:30:00.000Z', 'Europe/Madrid'], ['2026-12-07T00:30:00.000Z', 'America/New_York']] as const) {
    assert.equal(instanteDeHoraLocal(horaLocalDe(iso, z), z), iso, `${iso} en ${z}`);
  }
});

test('lo que no es una hora, o no existe en la zona, es null; nada se adivina', () => {
  assert.equal(instanteDeHoraLocal('2026-03-29T02:30', 'Europe/Madrid'), null, 'el salto de primavera: esa hora no existe');
  for (const malo of ['', '2026-12-06', '2026-02-30T10:00', '2026-12-06T24:00', 'el sábado']) assert.equal(instanteDeHoraLocal(malo, 'Europe/Madrid'), null, malo);
  assert.equal(horaLocalDe(null), '');
  assert.equal(horaLocalDe('no'), '');
});
