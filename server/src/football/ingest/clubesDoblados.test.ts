// Dos fuentes, un club y dos ids: football-data fecha en hora británica, un día después que openfootball para los
// partidos de América, y el emparejado por fecha no reconocía a Toluca en «Deportivo Toluca». En la Liga MX eran
// ocho clubes dobles y unos 600 partidos contados dos veces; en Argentina iban a ser dos (24-dic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../test/setup.ts';

const { getDb } = await import('../../db.ts');
const { clubesDoblados, crucesContradictorios, parejasDudosas, unificarClubesDoblados, partidosDoblados } = await import('./clubesDoblados.ts');
const { buildTeamIndex, normalizeTeamName } = await import('./teamNames.ts');

const db = getDb();
type Fila = [dia: number, local: string, visitante: string, gl: number, gv: number];
const fecha = (dia: number) => new Date(Date.UTC(2026, 0, dia)).toISOString().slice(0, 10).replace(/-/g, '');
/** Partidos de una fuente: con cuotas (football-data) o con descanso (openfootball). */
function meter(liga: string, season: number, filas: Fila[], fuente: 'fd' | 'of'): void {
  const eq = db.prepare('INSERT OR IGNORE INTO fb_teams (id, league, name) VALUES (?, ?, ?)');
  const pa = db.prepare(
    "INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result, odds_home, odds_source, ht_home_goals) VALUES (?, ?, ?, ?, ?, ?, ?, 'H', ?, ?, ?)",
  );
  for (const [d, h, a, gl, gv] of filas) {
    for (const t of [h, a]) eq.run(t, liga, t.replace(/-/g, ' '));
    pa.run(liga, season, fecha(d), h, a, gl, gv, fuente === 'fd' ? 2.1 : null, fuente === 'fd' ? 'media de casas' : null, fuente === 'of' ? 0 : null);
  }
}
/** Diez jornadas del club contra rivales distintos, cada una con su marcador. */
const calendario = (club: string, corrido = 0): Fila[] =>
  Array.from({ length: 10 }, (_, i): Fila => (i % 2 ? [i * 7 + 1 + corrido, `r${i}`, club, i % 4, 1] : [i * 7 + 1 + corrido, club, `r${i}`, i % 4, 2]));
const n = (sql: string, ...p: string[]) => (db.prepare(sql).get(...p) as { n: number }).n;

test('dos ids con el mismo calendario son un club: queda el más reciente, y cada partido una vez con lo de las dos fuentes', () => {
  const L = 't_cd_mx';
  meter(L, 2026, calendario('deportivo-toluca'), 'of');
  meter(L, 2026, calendario('toluca', 1), 'fd'); // la hora británica: un día después
  meter(L, 2027, [[200, 'toluca', 'r1', 3, 0]], 'fd');
  assert.equal(partidosDoblados(L), 0, 'con los clubes sin unir no se ven como el mismo partido');
  assert.deepEqual(clubesDoblados(L).map((f) => `${f.viejo}→${f.nuevo}`), ['deportivo-toluca→toluca']);

  const r = unificarClubesDoblados(L);
  assert.deepEqual([r.clubes.length, r.partidos], [1, 10]);
  assert.equal(n('SELECT COUNT(*) AS n FROM fb_matches WHERE league = ?', L), 11);
  assert.equal(n("SELECT COUNT(*) AS n FROM fb_teams WHERE league = ? AND id LIKE '%toluca%'", L), 1);
  // La fecha de openfootball (la del estadio), con las cuotas de football-data y el descanso de openfootball.
  assert.deepEqual({ ...db.prepare('SELECT match_date AS f, odds_home AS o, ht_home_goals AS d FROM fb_matches WHERE league = ? ORDER BY match_date LIMIT 1').get(L) }, { f: fecha(1), o: 2.1, d: 0 });
  assert.equal(buildTeamIndex(L as never).get(normalizeTeamName('deportivo toluca')), 'toluca', 'la próxima ingesta cae en el mismo club');
  assert.deepEqual(unificarClubesDoblados(L), { clubes: [], partidos: 0 }, 'repetirlo no cambia nada');
});

test('el mismo partido con un día de diferencia, ya con el mismo id, se junta aunque la pareja se repita en la temporada', () => {
  const L = 't_cd_liguilla';
  meter(L, 2026, [[1, 'a', 'b', 1, 0], [60, 'a', 'b', 2, 1]], 'of');
  meter(L, 2026, [[2, 'a', 'b', 1, 0], [61, 'a', 'b', 2, 1]], 'fd');
  meter(L, 2026, [[4, 'b', 'a', 1, 0], [90, 'a', 'b', 2, 1]], 'fd'); // la vuelta, y otro con el mismo marcador un mes después
  assert.equal(partidosDoblados(L), 2);
  assert.deepEqual(unificarClubesDoblados(L), { clubes: [], partidos: 2 });
  assert.deepEqual(db.prepare('SELECT match_date AS f FROM fb_matches WHERE league = ? ORDER BY 1').all(L).map((x) => x.f), [1, 4, 60, 90].map(fecha));
});

test('dos clubes parecidos no se unen: ni con media temporada igual, ni si se han enfrentado', () => {
  const media = 't_cd_media';
  meter(media, 2026, calendario('uno'), 'of');
  meter(media, 2026, [...calendario('dos', 1).slice(0, 6), ...calendario('dos', 1).slice(6).map(([d, h, a, gl, gv]): Fila => [d, h, a, gl + 3, gv])], 'fd');
  assert.deepEqual(clubesDoblados(media), []);

  const derbi = 't_cd_derbi';
  meter(derbi, 2026, calendario('uno'), 'of');
  meter(derbi, 2026, [...calendario('dos', 1), [120, 'uno', 'dos', 1, 1]], 'fd');
  assert.deepEqual(clubesDoblados(derbi), []);

  const pocos = 't_cd_pocos';
  meter(pocos, 2026, calendario('uno').slice(0, 5), 'of');
  meter(pocos, 2026, calendario('dos', 1).slice(0, 5), 'fd');
  assert.deepEqual(clubesDoblados(pocos), [], 'con cinco partidos no se decide');
});

test('el id que queda es el de football-data (con cuotas), acabe donde acabe el calendario', () => {
  // Con «el más reciente», al ir las dos fuentes al día el id cambiaba de una noche a otra (data-guardian).
  for (const jornadas of [9, 10]) {
    const L = `t_cd_estable_${jornadas}`;
    meter(L, 2026, calendario('deportivo-toluca').slice(0, 10), 'of');
    meter(L, 2026, calendario('toluca', 1).slice(0, jornadas), 'fd');
    assert.deepEqual(clubesDoblados(L).map((f) => f.nuevo), ['toluca'], `${jornadas} jornadas`);
  }
});

test('tres ids con el mismo calendario no se unen, pero se dicen; y el mismo cruce con dos marcadores, también', () => {
  const L = 't_cd_tres';
  meter(L, 2026, calendario('uno'), 'of');
  meter(L, 2026, calendario('dos', 1), 'fd');
  meter(L, 2026, calendario('tres', 1), 'fd');
  assert.deepEqual(clubesDoblados(L), []);
  assert.equal(parejasDudosas(L).length, 3);

  const M = 't_cd_marcador';
  meter(M, 2026, [[1, 'a', 'b', 3, 0], [50, 'b', 'a', 1, 1]], 'of');
  meter(M, 2026, [[2, 'a', 'b', 0, 2]], 'fd');
  assert.equal(partidosDoblados(M), 0);
  assert.deepEqual(crucesContradictorios(M), [`${fecha(1)} a–b 3-0 y ${fecha(2)} 0-2`]);
});

test('dos partidos de la misma fuente a tres días son dos, aunque acaben igual (MLS de 2020: Toronto–Vancouver)', () => {
  const L = 't_cd_mls';
  meter(L, 2021, [[1, 'toronto', 'vancouver', 3, 0], [4, 'toronto', 'vancouver', 1, 0], [30, 'san-jose', 'portland', 1, 1], [33, 'san-jose', 'portland', 1, 1]], 'fd');
  assert.equal(partidosDoblados(L), 0);
  assert.deepEqual(crucesContradictorios(L), []);
  assert.deepEqual(unificarClubesDoblados(L), { clubes: [], partidos: 0 });
});
