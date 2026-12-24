// EL FALLO (24-dic): Houston Comets entró en la lista de equipos de la WNBA antes de jugar, «ningún
// equipo sin partidos» falló, y con ella se paró la publicación diaria de los SIETE deportes desde el
// 13 de diciembre. La comprobación nació para cazar una franquicia partida en dos ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equiposSinPartidos } from './equipos.ts';

const e = (league: string, id: string, name: string, n: number) => ({ league, id, name, n });

test('una franquicia nueva de una liga cerrada, aún sin jugar, no es un error', () => {
  const r = equiposSinPartidos([e('wnba', 'houston-comets', 'Houston Comets', 0), e('wnba', 'dallas-wings', 'Dallas Wings', 280)]);
  assert.deepEqual(r, { huerfanos: [], nuevos: ['houston-comets'] });
});

test('el fallo para el que nació sigue saltando: la misma franquicia con dos nombres', () => {
  assert.deepEqual(equiposSinPartidos([e('nba', 'lakers', 'Lakers', 0), e('nba', 'los-angeles-lakers', 'Los Angeles Lakers', 500)]).huerfanos, ['lakers']);
  assert.deepEqual(equiposSinPartidos([e('nba', 'los-angeles-lakers', 'Los Angeles Lakers', 0), e('nba', 'lakers', 'Lakers', 500)]).huerfanos, ['los-angeles-lakers']);
});

test('en una liga abierta (clubes, universidades) un equipo sin partidos sigue siendo un error, salvo el recién ascendido', () => {
  const filas = [e('epl', 'nuevo-fc', 'Nuevo FC', 0), e('epl', 'arsenal', 'Arsenal', 400)];
  assert.deepEqual(equiposSinPartidos(filas).huerfanos, ['nuevo-fc']);
  assert.deepEqual(equiposSinPartidos(filas, new Set(['epl|nuevo-fc'])), { huerfanos: [], nuevos: [] });
});

test('demasiados nuevos a la vez no son una expansión: es la fuente cambiando los nombres', () => {
  const r = equiposSinPartidos([e('nhl', 'a', 'Alfa Uno', 0), e('nhl', 'b', 'Beta Dos', 0), e('nhl', 'c', 'Gama Tres', 0), e('nhl', 'd', 'Delta Cuatro', 90)]);
  assert.deepEqual(r, { huerfanos: ['a', 'b', 'c'], nuevos: [] });
});

test('un equipo renombrado o abreviado no es nuevo: comparte alguna palabra con el que juega (revisión data-guardian)', () => {
  for (const [liga, nuevo, viejo] of [['nba', 'LA Clippers', 'Los Angeles Clippers'], ['nhl', 'Utah Mammoth', 'Utah Hockey Club'], ['mlb', 'Cleveland Guardians', 'Cleveland Indians'], ['nfl', 'NY Giants', 'New York Giants']]) {
    assert.deepEqual(equiposSinPartidos([e(liga, 'x', nuevo, 0), e(liga, 'y', viejo, 300)]).huerfanos, ['x'], nuevo);
  }
  assert.deepEqual(equiposSinPartidos([e('nba', 'x', 'San Juan Coquís', 0), e('nba', 'y', 'San Antonio Spurs', 300), e('nba', 'z', 'Los Angeles Lakers', 300)]).nuevos, ['x'], '«San» o «New» no es un nombre');
});
