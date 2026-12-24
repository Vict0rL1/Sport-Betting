// La cadena de Markov del tenis en vivo (revisión del 24-dic).
//
// EL FALLO: cada nivel se llamaba a sí mismo sin guardar nada, así que un 0-0 al mejor de cinco
// recalculaba los mismos marcadores miles de veces: 6 segundos por punto, con el servidor entero
// parado (es de un solo hilo). La prueba «tenis punto a punto» fallaba de vez en cuando por eso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { gameProb, tiebreakProb, setProb, matchProb } = await import('./markov.ts');
const { evaluate } = await import('./engine.ts');

// La definición, tal como estaba: recursión directa, sin memoria. Es la referencia.
type SetO = { tiebreak?: boolean; tiebreakTo?: number };
const saca = (t: number, o: 1 | 2): 1 | 2 => (Math.floor((t + 1) / 2) % 2 === 0 ? o : o === 1 ? 2 : 1);
function tb(p1: number, p2: number, a: number, b: number, o: 1 | 2, target: number): number {
  if (a >= target && a - b >= 2) return 1;
  if (b >= target && b - a >= 2) return 0;
  const p = saca(a + b, o) === 1 ? p1 : 1 - p2;
  if (a >= target - 1 && b >= target - 1) {
    const w = p1 * (1 - p2);
    const l = (1 - p1) * p2;
    const e = w + l > 0 ? w / (w + l) : 0.5;
    return a === b ? e : a > b ? p + (1 - p) * e : p * e;
  }
  return p * tb(p1, p2, a + 1, b, o, target) + (1 - p) * tb(p1, p2, a, b + 1, o, target);
}
function set(p1: number, p2: number, g1: number, g2: number, s: 1 | 2, pt: { server: number; returner: number } | null, o: SetO): number {
  const conTb = o.tiebreak ?? true;
  if (g1 >= 6 && g1 - g2 >= 2) return 1;
  if (g2 >= 6 && g2 - g1 >= 2) return 0;
  if (g1 === 7 && g2 <= 6) return 1;
  if (g2 === 7 && g1 <= 6) return 0;
  if (conTb && g1 === 6 && g2 === 6) return tb(p1, p2, pt?.server ?? 0, pt?.returner ?? 0, s, o.tiebreakTo ?? 7);
  const j = gameProb(s === 1 ? p1 : p2, pt?.server ?? 0, pt?.returner ?? 0);
  const g = s === 1 ? j : 1 - j;
  const otro: 1 | 2 = s === 1 ? 2 : 1;
  return g * set(p1, p2, g1 + 1, g2, otro, null, o) + (1 - g) * set(p1, p2, g1, g2 + 1, otro, null, o);
}

test('mismo número que la definición, hasta el último bit, desde marcadores de todo tipo', () => {
  for (const [p1, p2] of [[0.64, 0.61], [0.75, 0.72], [0.5, 0.9]] as const) {
    for (const [a, b] of [[0, 0], [3, 5], [5, 6], [6, 6], [7, 6]] as const) {
      for (const o of [1, 2] as const) assert.equal(tiebreakProb(p1, p2, a, b, o), tb(p1, p2, a, b, o, 7), `tiebreak ${a}-${b}`);
    }
    for (const [g1, g2] of [[3, 2], [5, 5], [4, 5], [6, 5], [6, 6], [2, 5]] as const) {
      for (const s of [1, 2] as const) {
        for (const pt of [null, { server: 2, returner: 3 }, { server: 4, returner: 3 }]) {
          assert.equal(setProb(p1, p2, g1, g2, s, pt), set(p1, p2, g1, g2, s, pt, {}), `set ${g1}-${g2}, saca ${s}`);
        }
      }
    }
  }
});

test('las reglas del set decisivo no se mezclan con las de los demás (la memoria es de cada juego de reglas)', () => {
  const con = matchProb(0.72, 0.66, 1, 1, 5, 5, 1, null, { bestOf: 3 });
  const largo = matchProb(0.72, 0.66, 1, 1, 5, 5, 1, null, { bestOf: 3, decidingSet: { tiebreak: false } });
  assert.notEqual(con, largo);
  assert.equal(con, setProb(0.72, 0.66, 5, 5, 1, null));
  assert.equal(largo, setProb(0.72, 0.66, 5, 5, 1, null, { tiebreak: false }));
});

test('EL FALLO: un punto al mejor de cinco se calcula al momento (eran 6 segundos con todo parado)', () => {
  const t = performance.now();
  for (let i = 0; i < 5; i++) {
    evaluate({ state: { sets: [0, 0], games: [0, 0], points: [i % 3, 0], server: 1, bestOf: 5 }, prior: [0.68, 0.628] });
  }
  const ms = (performance.now() - t) / 5;
  assert.ok(ms < 200, `${Math.round(ms)} ms por punto`);
});
