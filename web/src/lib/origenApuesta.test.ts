import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loQueVale, type Origen, type Probabilidades } from './origenApuesta.ts';

const ORIGEN: Origen = { sport: 'football', event: 'Boca vs Aldosivi', matchKey: 'argentina|boc|ald', horaDeLaLista: null };
const PROB: Probabilidades = { model: 0.54, market: 0.4, selection: 'Boca', mercado: 'moneyline' };
const ESCRITO = { sport: 'football', event: 'Boca vs Aldosivi', market: 'moneyline', selection: 'Boca', commence_time: '2026-12-27T21:00' };

test('sin tocar nada, todo es de su partido', () => {
  assert.deepEqual(loQueVale(ORIGEN, PROB, ESCRITO), { vale: true, matchKey: 'argentina|boc|ald', model: 0.54, market: 0.4, hora: '2026-12-27T21:00', horaDeLaLista: null });
});

test('con otro partido escrito a mano no se arrastra nada; la hora, solo si se escribió, aunque sea la misma', () => {
  const otro = { ...ESCRITO, event: 'River vs Racing', selection: 'River' };
  assert.deepEqual(loQueVale(ORIGEN, PROB, otro), { vale: false, matchKey: null, model: null, market: null, hora: '', horaDeLaLista: null });
  assert.equal(loQueVale(ORIGEN, PROB, otro, true).hora, '2026-12-27T21:00', 'dos partidos pueden empezar a la vez');
  assert.equal(loQueVale(ORIGEN, PROB, { ...ESCRITO, sport: 'nfl' }).matchKey, null, 'otro deporte es otro partido');
});

test('la probabilidad es de su selección y su mercado: al cambiarlos se va, y el partido se queda', () => {
  for (const cambio of [{ selection: 'Aldosivi' }, { market: 'spread' }]) {
    const v = loQueVale(ORIGEN, PROB, { ...ESCRITO, ...cambio });
    assert.deepEqual([v.model, v.market, v.matchKey], [null, null, 'argentina|boc|ald'], JSON.stringify(cambio));
  }
});

test('corregir el nombre o el deporte de una apuesta sin partido enlazado no le quita la liga ni la hora', () => {
  for (const cambio of [{ event: 'Boca - Aldosivi' }, { sport: 'nfl' }]) {
    const v = loQueVale({ ...ORIGEN, matchKey: null }, PROB, { ...ESCRITO, ...cambio });
    assert.deepEqual([v.vale, v.hora, v.model], [true, '2026-12-27T21:00', 0.54]);
  }
});

test('un espacio de más no es otro partido ni otra selección: el servidor los recorta', () => {
  const v = loQueVale(ORIGEN, PROB, { ...ESCRITO, event: 'Boca vs Aldosivi ', selection: ' Boca' });
  assert.deepEqual([v.matchKey, v.model], ['argentina|boc|ald', 0.54]);
});

test('un formulario en blanco no tiene de dónde arrastrar', () => {
  assert.deepEqual(loQueVale(null, null, ESCRITO), { vale: true, matchKey: null, model: null, market: null, hora: ESCRITO.commence_time, horaDeLaLista: null });
});
