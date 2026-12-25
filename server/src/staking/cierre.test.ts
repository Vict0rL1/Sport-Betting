// El fútbol apostaba en papel a mitad de tamaño porque «no hay cuotas históricas con las que comprobarlo», y las
// había: 33.000 partidos con el cierre de Pinnacle, y el modelo, peor en todos los periodos (quant-reviewer, 24-dic).
// La regla del proyecto para eso es la de la NFL: no apostar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { calibrationMultiplier, conservarVeredicto, contraElCierre, peorQueElCierre, readCalibration } = await import('./calibration.ts');
const { deEvaluacion } = await import('../alerts/detectors.ts');
const { markdownDiario } = await import('../informes/diario.ts');
const { decideEvent } = await import('./policy.ts');

const ln = Math.log;

test('contraElCierre: positivo es peor que el mercado, y sin una muestra de verdad no hay veredicto', () => {
  const peor = contraElCierre([
    { modelo: [0.5, 0.3, 0.2], cierre: [0.6, 0.25, 0.15], y: 0 },
    { modelo: [0.4, 0.3, 0.3], cierre: [0.3, 0.3, 0.4], y: 2 },
    { modelo: [0.9, 0.05, 0.05], cierre: null, y: 1 }, // sin precio no cuenta
  ], 1);
  assert.equal(peor.nMarket, 2);
  assert.equal(peor.beatsMarket, false);
  assert.ok(Math.abs(peor.vsMarketLogLoss! - (-ln(0.5) - ln(0.3) + ln(0.6) + ln(0.4)) / 2) < 1e-12);
  const bueno = { modelo: [0.7, 0.3], cierre: [0.6, 0.4], y: 0 };
  assert.equal(contraElCierre(Array.from({ length: 1000 }, () => bueno)).beatsMarket, true);
  // Con un partido «ganaba al mercado», y el importe subía en vez de quedarse en cero (quant-reviewer).
  assert.deepEqual(contraElCierre(Array.from({ length: 999 }, () => bueno)), { beatsMarket: null, vsMarketLogLoss: null, nMarket: 999 });
  assert.deepEqual(contraElCierre([{ modelo: [0.7, 0.3], cierre: null, y: 0 }]), { beatsMarket: null, vsMarketLogLoss: null, nMarket: 0 });
});

test('un modelo medido peor que el cierre no apuesta, y el motivo lo dice', () => {
  const cal = { football: { ece: 0.009, n: 90000, beatsMarket: false, vsMarketLogLoss: 0.0194, nMarket: 30000, measuredAt: '' } };
  const m = calibrationMultiplier('football', cal);
  assert.equal(m.multiplier, 0);
  assert.match(m.reason, /PEOR que la línea de cierre \(\+0\.01940 de log loss sobre 30\.000 partidos\)/, 'los partidos con precio, no las predicciones');
  const d = decideEvent([{ label: 'A', p: 0.7, odds: 2 }], { sport: 'football', bankroll: 1000, openExposure: 0 } as never, undefined, cal);
  assert.equal(d?.stake ?? 0, 0);
  assert.equal(d?.blockedBy, 'el modelo es peor que la línea de cierre');
});

test('el fichero del repositorio: el fútbol y la NFL, medidos contra el cierre, están a cero; los demás siguen igual', () => {
  const cal = readCalibration();
  for (const d of ['football', 'nfl']) {
    assert.equal(cal[d].beatsMarket, false, d);
    assert.equal(calibrationMultiplier(d, cal).multiplier, 0, d);
  }
  assert.ok(cal.football.nMarket! > 20_000, 'medido con muestra de verdad');
  for (const d of ['tennis', 'basketball', 'baseball', 'nhl', 'ufc']) {
    assert.equal(cal[d].beatsMarket, null, `${d}: sin cuotas históricas no hay veredicto`);
    assert.ok(calibrationMultiplier(d, cal).multiplier > 0, d);
  }
});

test('las pantallas saben que el banco no apuesta en ese deporte', () => {
  assert.equal(peorQueElCierre('football'), true);
  assert.equal(peorQueElCierre('nfl'), true);
  assert.equal(peorQueElCierre('tennis'), false);
  assert.equal(peorQueElCierre('no-existe'), false);
});

test('medir sobre una base con pocos cierres no borra el veredicto que ya había', () => {
  const antes = { ece: 0.01, n: 90000, beatsMarket: false, vsMarketLogLoss: 0.02, nMarket: 30000, measuredAt: '2026-12-25' };
  const sinMuestra = { beatsMarket: null, vsMarketLogLoss: null, nMarket: 12 };
  assert.deepEqual(conservarVeredicto(sinMuestra, antes), { beatsMarket: false, vsMarketLogLoss: 0.02, nMarket: 30000 });
  assert.deepEqual(conservarVeredicto(sinMuestra, undefined), sinMuestra);
  const nuevo = { beatsMarket: true, vsMarketLogLoss: -0.01, nMarket: 5000 };
  assert.deepEqual(conservarVeredicto(nuevo, antes), nuevo, 'con muestra manda lo nuevo');
});

test('ningún aviso anuncia un BET en un deporte en el que el banco no apuesta', () => {
  const pasa = (sinBanco: boolean) =>
    deEvaluacion(null, { decision: 'BET', data_quality: 90, razones: [], deriva: null, seleccion: 'Local', edge: 0.12, sinBanco }, 'Local vs Visitante').map((x) => x.type);
  assert.deepEqual(pasa(true), []);
  assert.deepEqual(pasa(false), ['edge_umbral']);
});

test('el resumen del día no marca «con valor» un partido de un deporte en el que el banco no apuesta', () => {
  const fila = (sport: string): string => {
    const partido = { sport, partido: `Local ${sport} vs Visitante`, cuando: '2026-12-25T20:00:00Z', favorito: 'Local', probabilidad: 0.6, confianza: 'ALTA', decision: 'BET', ventaja: 0.1, url: '/x' };
    const d = {
      fecha: '2026-12-25', zona: 'UTC', generado: '2026-12-25T08:00:00Z',
      hoy: { partidos: [partido], total: 1, sinPrediccion: 0, demo: 0 },
      ayer: { fecha: '2026-12-24', porDeporte: [] },
      banco: { banco: 1000, beneficio: 0, liquidadas: 0, pendientes: 0, roi: null, aviso: null, motivo: null },
      estrategias: [], alertas: { total: 0, porTipo: [], destacadas: [] },
    };
    return markdownDiario(d).markdown.split('\n').find((l) => l.includes(partido.partido)) ?? '';
  };
  assert.match(fila('nhl'), /ALTA · con valor/);
  assert.match(fila('football'), /ALTA \|/);
  assert.match(fila('nfl'), /ALTA \|/);
});
