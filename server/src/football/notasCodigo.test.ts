// La nota del post-proceso y el aviso de calendario llevan su código (propuesta 6 del 30-nov): sin él,
// la web en inglés enseñaba la frase del servidor en español. La frase del servidor no cambia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../test/setup.ts';

const { postprocess } = await import('../postprocess/apply.ts');
const { getPostprocess } = await import('../postprocess/params.ts');
const { rotationRisk } = await import('./lineups.ts');
const { EXPLICACIONES, rellenar } = await import('../explicaciones/index.ts');
const { getDb } = await import('../db.ts');

const enCatalogo = (codigo: string) => assert.ok(codigo in EXPLICACIONES, `${codigo} no está en el catálogo`);

test('post-proceso: cada rama sin mezcla lleva el código de su porqué; la mezclada no lleva nota', () => {
  const raw = [0.5, 0.3, 0.2];
  const sinParams = postprocess('deporte-que-no-existe', raw, null).applied;
  assert.equal(sinParams.nota?.codigo, 'postproceso.nota.sinParametros');
  assert.equal(sinParams.note, EXPLICACIONES['postproceso.nota.sinParametros'], 'la frase de siempre');

  const sinPrecio = postprocess('football', raw, null).applied;
  assert.equal(sinPrecio.nota?.codigo, 'postproceso.nota.sinPrecio');
  assert.equal(sinPrecio.note, EXPLICACIONES['postproceso.nota.sinPrecio']);

  // El fútbol no tiene peso de mezcla medido: su nota medida lleva cifras, el código no.
  const fb = getPostprocess('football');
  if (fb && !fb.blend) {
    const conPrecio = postprocess('football', raw, [0.45, 0.3, 0.25]).applied;
    assert.equal(conPrecio.nota?.codigo, fb.measured.blendNote ? 'postproceso.nota.sinCuotasHistoricas' : 'postproceso.nota.sinPeso');
    assert.equal(conPrecio.note, fb.measured.blendNote ?? EXPLICACIONES['postproceso.nota.sinPeso'], 'la API sigue dando la nota medida, con sus cifras');
  }
  const nfl = getPostprocess('nfl');
  if (nfl?.blend) {
    const mezclada = postprocess('nfl', [0.6, 0.4], [0.55, 0.45]).applied;
    assert.equal(mezclada.nota, undefined);
    assert.equal(mezclada.note, undefined);
  }
  for (const a of [sinParams, sinPrecio]) enCatalogo(a.nota!.codigo);
});

test('calendario: la frase de siempre, y su código con los mismos números', () => {
  const db = getDb();
  db.prepare("INSERT INTO fb_teams (id, league, name) VALUES ('cal1', 'epl', 'Calendario FC')").run();
  const ins = db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES ('epl', 2026, ?, 'cal1', 'otro', 1, 0, 'H')");
  const casos: [string, string][] = [];
  // Semana limpia: nada en los diez días anteriores al 20261101.
  casos.push(['20261101', 'Semana limpia: un partido o menos en los últimos diez días.']);
  // Dos partidos y solo dos días de descanso.
  ins.run('20261110');
  ins.run('20261113');
  casos.push(['20261115', '2 partidos en 10 días y solo 2 de descanso: es probable que rote.']);
  // Dos partidos en la ventana (13 y 18), el último hace cinco días.
  ins.run('20261118');
  casos.push(['20261123', '2 partidos en 10 días.']);
  for (const [dia, frase] of casos) {
    const r = rotationRisk('epl', 'cal1', dia);
    assert.equal(r.reason, frase, dia);
    enCatalogo(r.explicacion.codigo);
    assert.equal(rellenar(EXPLICACIONES[r.explicacion.codigo as keyof typeof EXPLICACIONES], r.explicacion.params), frase, `el código y sus parámetros dicen lo mismo (${dia})`);
  }
});
