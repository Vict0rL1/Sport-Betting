// Revisión de quant-reviewer (30-nov), mirar al futuro latente: la reconstrucción de la UFC usaba
// `pesosVigentes`, ajustados con TODAS las peleas anteriores al holdout. Con el holdout cerrado, toda
// pelea que se reconstruye está dentro de ese ajuste. El backtest usa `walkForward` (solo años
// anteriores a cada pelea), y la reconstrucción tiene que decir lo mismo que el backtest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { guardarArchivo } = await import('../ufc/ingest.ts');
const { reconstruirDesde } = await import('./reconstruct.ts');
const { leerPeleas, leerFichas, recorrer } = await import('../ufc/evaluacion.ts');
const { walkForward, MODELO_PUBLICADO } = await import('../ufc/combinado.ts');
const { UFC } = await import('../ufc/model.ts');
const { FINAL_HOLDOUT_FROM } = await import('../experiments/holdout.ts');

// 1.200 peleas sintéticas entre seis luchadores, de cinco años antes del holdout hasta su víspera.
const F = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((s, i) => ({ id: s.padStart(16, '0'), nombre: `Luchador ${i}`, nac: `19${85 + i}-01-01`, alc: 170 + 6 * i }));
const eventos: { id: string; nombre: string; fecha: string; lugar: null }[] = [];
const peleas: Record<string, unknown>[] = [];
let sem = 3;
const rnd = () => (sem = (sem * 16807) % 2147483647) / 2147483647;
const ultimoAbierto = FINAL_HOLDOUT_FROM.ufc - 1;
const t0 = Date.UTC(ultimoAbierto - 4, 0, 1);
const t1 = Date.UTC(ultimoAbierto, 11, 20);
const N = 1200;
for (let i = 0; i < N; i++) {
  const fecha = new Date(t0 + Math.floor(((t1 - t0) * i) / N)).toISOString().slice(0, 10);
  const ev = `e${String(i).padStart(14, '0')}`;
  eventos.push({ id: ev, nombre: `UFC ${i}`, fecha, lugar: null });
  const x = Math.floor(rnd() * 6);
  const z = (x + 1 + Math.floor(rnd() * 5)) % 6;
  const gana = rnd() < (x < z ? 0.7 : 0.3);
  peleas.push({ id: `f${String(i).padStart(15, '0')}`, evento_id: ev, fecha, orden: 0, luchador_a: F[x].id, luchador_b: F[z].id, nombre_a: F[x].nombre, nombre_b: F[z].nombre, resultado: gana ? 'A' : 'B', categoria: 'Light Heavyweight Bout', metodo: 'KO/TKO', asalto: 1, tiempo: '1:00', ambigua: false, sin_ficha: false });
}
guardarArchivo({ eventos, luchadores: F.map((f) => ({ id: f.id, nombre: f.nombre, apodo: null, altura_cm: 180, alcance_cm: f.alc, guardia: 'Orthodox', nacimiento: f.nac, ambiguo: false })), peleas, descartadas: { sinFecha: 0, ilegibles: 0 } } as never);

test('UFC: cada pelea reconstruida dice lo mismo que el walk-forward del backtest (sin mirar al futuro)', () => {
  const desde = `${ultimoAbierto}0701`;
  const rec = reconstruirDesde(desde).partidos.filter((p) => p.deporte === 'UFC');
  const { pasos } = recorrer(leerPeleas(), UFC, leerFichas());
  const wf = walkForward(pasos, MODELO_PUBLICADO);
  const idx = pasos.map((_, i) => i).filter((i) => pasos[i].fecha >= `${ultimoAbierto}-07-01` && pasos[i].puntuable);
  assert.ok(idx.length > 50);
  assert.equal(rec.length, idx.length);
  const dif = Math.max(...idx.map((i, k) => Math.abs(rec[k].probs[0] - (wf.p[i] as number))));
  assert.ok(dif < 1e-9, `diferencia máxima con el backtest: ${dif}`);
});
