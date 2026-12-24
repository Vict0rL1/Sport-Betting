// 24-dic: el archivo no tenía ni un partido de playoffs de la NBA ni del torneo masculino de la NCAA en
// ninguna temporada, y ninguna comprobación lo decía. Es un aviso, no un fallo: la fuente puede no darlos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { temporadasSinPostemporada } = await import('./postemporada.ts');

const DIC = new Date('2026-12-24T12:00:00Z');
const fila = (league: string, season: number, postemporada: number) => ({ league, season, postemporada });

test('avisa de las temporadas acabadas sin postemporada, y no de la que está en curso', () => {
  const filas = [fila('nba', 2025, 0), fila('nba', 2026, 84), fila('nba', 2027, 0), fila('ncaab', 2026, 0), fila('ncaab', 2027, 0)];
  assert.deepEqual(temporadasSinPostemporada(filas, DIC), ['nba 2025', 'ncaab 2026']);
});

test('la última temporada del archivo cuenta como acabada desde agosto, aunque la siguiente no haya empezado', () => {
  assert.deepEqual(temporadasSinPostemporada([fila('nba', 2027, 0)], new Date('2027-05-10T12:00:00Z')), []);
  assert.deepEqual(temporadasSinPostemporada([fila('nba', 2027, 0)], new Date('2027-08-02T12:00:00Z')), ['nba 2027']);
});

test('el torneo de la NCAA de 2020 no se jugó (COVID): no es un hueco', () => {
  assert.deepEqual(temporadasSinPostemporada([fila('ncaab', 2020, 0), fila('nba', 2020, 0)], DIC), ['nba 2020']);
});
