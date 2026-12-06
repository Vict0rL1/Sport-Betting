// La frase del mercado dice lo mismo que el veredicto que decide la ventaja, también justo en el umbral
// (revisión de quant-reviewer de la propuesta 4: antes se recalculaba con otra resta).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareToMarket, VALUE_THRESHOLD } from './market.ts';
import { sentidoMercado } from './explicar.ts';

test('en el umbral de 5 pp, la frase sigue al veredicto', () => {
  // El caso de la revisión: el jugador 1 al 29,853 % para el modelo y al 24,853 % para el mercado.
  const prob1 = 0.29853;
  const market = { odds1: 4, odds2: 1.3, implied1: 0.24853, implied2: 0.75147, overround: 1.02 };
  const c = compareToMarket(prob1, market);
  assert.equal(c.verdict, 'value_p1', 'la ventaja la ve en el jugador 1, el no favorito');
  // La resta de antes, con el favorito (jugador 2), quedaba por debajo del umbral y decía «coincide».
  const restaDeAntes = (1 - prob1 - market.implied2) * 100;
  assert.ok(Math.abs(restaDeAntes) < VALUE_THRESHOLD * 100, `la resta de antes: ${restaDeAntes}`);
  assert.equal(sentidoMercado(c.verdict, prob1 >= 0.5), 'pesimista', 'el modelo le da al favorito menos que el mercado');
});

test('lejos del umbral, lo de siempre', () => {
  assert.equal(sentidoMercado('agree', true), 'coincide');
  assert.equal(sentidoMercado('value_p1', true), 'optimista');
  assert.equal(sentidoMercado('value_p2', true), 'pesimista');
  assert.equal(sentidoMercado('value_p2', false), 'optimista');
  assert.equal(sentidoMercado('value_p1', false), 'pesimista');
});
