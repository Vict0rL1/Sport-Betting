// Las fechas tecleadas en Partidos y Archivo (24-dic): el navegador da por buena una fecha desde la
// primera cifra del año, y se pedía el día 0002-12-27.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fechaCompleta, valeAlConfirmar } from './campoFecha.ts';

test('los años a medio teclear de 2026 no son una fecha entera; 2026 sí', () => {
  for (const v of ['', '0002-12-27', '0020-12-27', '0202-12-27', '1999-12-31', '20261-12-27']) assert.equal(fechaCompleta(v), false, v);
  assert.equal(fechaCompleta('2000-01-01'), true);
  assert.equal(fechaCompleta('2026-12-27'), true);
});

test('al confirmar: vaciar el campo quita la fecha, pero una a medias no la quita ni se adivina', () => {
  assert.equal(valeAlConfirmar('2026-12-27', false), true);
  assert.equal(valeAlConfirmar('', false), true, 'vaciado a propósito');
  assert.equal(valeAlConfirmar('', true), false, 'faltan trozos por rellenar');
  assert.equal(valeAlConfirmar('0026-12-27', false), false, 'un año de dos cifras no se convierte en 2026');
});
