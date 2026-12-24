// La frase y las barras dicen el mismo favorito, en los siete deportes (24-dic: «Gana Houston» encima de
// Filadelfia 55 % – Houston 45 %).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';
import type { SportId } from '../sports.ts';

const { alinearVeredicto, tramoDeConfianza } = await import('./veredicto.ts');

const equipos = { home: { name: 'Filadelfia' }, away: { name: 'Houston' } };
const favorito = (v: Record<string, unknown>) => String(v.label ?? v.favoredName);

test('la NFL: el favorito, el margen y «igualado» salen de la probabilidad que se enseña', () => {
  const p = alinearVeredicto('nfl', { teams: equipos, final: { home: 0.551, away: 0.449 }, model: { home: 0.404, away: 0.593 }, verdict: { label: 'Gana Houston', close: false, marginPp: 18.9 } } as object) as { verdict: Record<string, unknown> };
  assert.equal(p.verdict.label, 'Gana Filadelfia');
  assert.equal(p.verdict.marginPp, 10.2);
  assert.equal(p.verdict.close, false);
});

test('en los demás deportes, cuando lo publicado y lo de ahora tienen favoritos distintos, manda la cabecera', () => {
  const base = { teams: equipos, players: { p1: { name: 'Filadelfia' }, p2: { name: 'Houston' } }, reliability: { marginPp: 3 }, verdict: {} };
  const casos: [SportId, object][] = [
    ['nhl', { final: { home: 0.56, away: 0.44 } }],
    ['ufc', { fighters: { home: { name: 'Filadelfia' }, away: { name: 'Houston' } }, final: { home: 0.56, away: 0.44 } }],
    ['baseball', { model: { home: 0.56, away: 0.44 } }],
    ['basketball', { model: { probHome: 0.56, probAway: 0.44 } }],
    ['tennis', { model: { prob1: 0.56, prob2: 0.44 } }],
    ['football', { final: { home: 0.45, draw: 0.25, away: 0.3 } }],
  ];
  for (const [d, x] of casos) {
    const p = alinearVeredicto(d, { ...base, ...x }) as unknown as { verdict: Record<string, unknown> };
    assert.match(favorito(p.verdict), /Filadelfia/, d);
  }
  const f = alinearVeredicto('football', { ...base, final: { home: 0.3, draw: 0.36, away: 0.34 } }) as unknown as { verdict: { outcome: string; open: boolean; doubleChance: { outcome: string; probability: number } } };
  assert.deepEqual([f.verdict.outcome, f.verdict.open, f.verdict.doubleChance.outcome], ['draw', true, 'X2']);
  assert.equal(tramoDeConfianza(0.5), 'toss_up');
  assert.equal(tramoDeConfianza(0.2), 'strong');
});

test('tenis: el titular de la tarjeta también sale de la cabecera, no del cálculo de ahora (revisión quant)', () => {
  const p = alinearVeredicto('tennis', {
    players: { p1: { name: 'Mensik' }, p2: { name: 'Báez' } }, model: { prob1: 0.36, prob2: 0.64 }, scorelines: { bestOf: 3, outcomes: [] }, verdict: {},
    summary: { headline: 'Lo más probable: gana Mensik (65,8 %)', bullets: ['x'], explicaciones: { headline: { codigo: 'tenis.titular', params: {} }, bullets: [] } },
  } as object) as unknown as { summary: { headline: string; bullets: string[]; explicaciones: { headline: { codigo: string; params: Record<string, unknown> } } } };
  assert.match(p.summary.headline, /Báez/);
  assert.match(p.summary.headline, /64/);
  assert.doesNotMatch(p.summary.headline, /Mensik \(/);
  assert.equal(p.summary.explicaciones.headline.codigo, 'tenis.titular');
  assert.deepEqual(p.summary.bullets, ['x']);
});
