// football-data.co.uk se bajaba una vez y nunca más (24-dic): en una máquina que conserva data/raw, la
// MLS y el Brasileirão (un fichero con todas las temporadas) se quedaban como el primer día, y las
// cuotas de cierre de la temporada en curso también. Red simulada y contada; clubes sintéticos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { simularFetch } from '../../test/setup.ts';

const { getDb } = await import('../../db.ts');
const { RAW_DIR } = await import('../../config.ts');
const { fijarTiempoPeticion } = await import('../../oddsApi.ts');
const { ingestFootballData, temporadaViva } = await import('./footballData.ts');

const CACHE = path.join(RAW_DIR, 'football', 'football-data-cache');
const partidos = (league: string) => (getDb().prepare('SELECT COUNT(*) AS n FROM fb_matches WHERE league = ?').get(league) as { n: number }).n;

/** Un fichero «extra»: un país, varias temporadas y la columna League. */
const extra = (liga: string, filas: [fecha: string, home: string, away: string, hg: number, ag: number][]) =>
  ['Country,League,Season,Date,Time,Home,Away,HG,AG,Res,AvgCH,AvgCD,AvgCA', ...filas.map(([d, h, a, hg, ag]) => `Pais,${liga},2026,${d},19:00,${h},${a},${hg},${ag},H,2.10,3.40,3.60`)].join('\n') + '\n';

/** Lo que se escribe en stderr mientras corre `fn`. */
async function conStderr(fn: () => Promise<unknown>): Promise<string> {
  const real = process.stderr.write;
  let texto = '';
  process.stderr.write = ((s: string | Uint8Array) => {
    texto += String(s);
    return true;
  }) as typeof process.stderr.write;
  try {
    await fn();
  } finally {
    process.stderr.write = real;
  }
  return texto;
}

test('un fichero de varias temporadas se vuelve a pedir en cada pasada, y si falla se usa la copia', async () => {
  const L = { id: 't_ref_extra', footballData: { kind: 'extra', file: 'T_EXTRA.csv', league: 'MLS' } } as never;
  const primera: Parameters<typeof extra>[1] = [['05/12/2026', 'Uno', 'Dos', 1, 0], ['06/12/2026', 'Tres', 'Cuatro', 2, 1]];
  const segunda: Parameters<typeof extra>[1] = [...primera, ['27/02/2027', 'Dos', 'Tres', 3, 1], ['06/03/2027', 'Cuatro', 'Uno', 1, 0]];
  let peticiones = 0;
  let responder: () => Response | Promise<Response> = () => new Response(extra('MLS', primera));
  simularFetch((url) => {
    assert.match(url, /\/new\/T_EXTRA\.csv$/);
    peticiones++;
    return responder();
  });
  try {
    await ingestFootballData(L, [2026, 2027]);
    assert.equal(partidos('t_ref_extra'), 2);
    assert.equal(peticiones, 1);

    responder = () => new Response(extra('MLS', segunda));
    await ingestFootballData(L, [2026, 2027]);
    assert.equal(peticiones, 2, 'la segunda pasada vuelve a pedir el fichero');
    assert.equal(partidos('t_ref_extra'), 4, 'y entran los dos partidos nuevos');

    // La fuente falla: se queda la copia buena, se sigue usando y se dice.
    const buena = fs.readFileSync(path.join(CACHE, 'T_EXTRA.csv'), 'utf8');
    const fallos: [string, () => Response | Promise<Response>][] = [
      ['HTTP 503', () => new Response('no', { status: 503 })],
      ['página de bloqueo con un 200', () => new Response('<html>bloqueado</html>'.repeat(200))],
      ['cortada', () => new Response(extra('MLS', []).padEnd(120, '\n'))],
      ['sin red', () => Promise.reject(new Error('ECONNRESET'))],
    ];
    for (const [nombre, f] of fallos) {
      responder = f;
      let r!: Awaited<ReturnType<typeof ingestFootballData>>;
      const dicho = await conStderr(async () => (r = await ingestFootballData(L, [2026, 2027])));
      assert.equal(r.matches, 4, `${nombre}: se leen los cuatro de la copia`);
      assert.match(dicho, /T_EXTRA\.csv.*copia/, `${nombre}: se dice`);
      assert.equal(fs.readFileSync(path.join(CACHE, 'T_EXTRA.csv'), 'utf8'), buena, `${nombre}: la copia sigue intacta`);
    }
    assert.equal(peticiones, 6);
    assert.deepEqual(fs.readdirSync(CACHE).filter((f) => f.startsWith('T_EXTRA')), ['T_EXTRA.csv'], 'sin temporales');
  } finally {
    simularFetch(null);
  }
});

test('una liga europea: la temporada en curso se vuelve a pedir; una cerrada, una sola vez', async () => {
  const L = { id: 't_ref_main', footballData: { kind: 'main', div: 'E0' } } as never;
  const hoy = new Date();
  const actual = hoy.getUTCMonth() + 1 >= 7 ? hoy.getUTCFullYear() + 1 : hoy.getUTCFullYear();
  const pedidas: string[] = [];
  simularFetch((url) => {
    const codigo = url.match(/\/(\d{4})\/E0\.csv$/)![1];
    pedidas.push(codigo);
    const d = `15/10/20${codigo.slice(0, 2)}`;
    return new Response(`Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,AvgH,AvgD,AvgA\nE0,${d},Uno,Dos,1,0,H,2.10,3.40,3.60\nE0,${d},Tres,Cuatro,2,2,D,2.10,3.40,3.60\n`);
  });
  try {
    for (let i = 0; i < 2; i++) await ingestFootballData(L, [actual - 3, actual]);
  } finally {
    simularFetch(null);
  }
  const cod = (fin: number) => `${String((fin - 1) % 100).padStart(2, '0')}${String(fin % 100).padStart(2, '0')}`;
  assert.deepEqual(pedidas, [cod(actual - 3), cod(actual), cod(actual)]);
});

test('qué temporadas están vivas: la en curso, y la anterior en las primeras semanas de la nueva', () => {
  const vivas = (dia: string) => [2025, 2026, 2027, 2028].filter((s) => temporadaViva(s, new Date(`${dia}T12:00:00Z`)));
  assert.deepEqual(vivas('2026-12-24'), [2027, 2028]);
  assert.deepEqual(vivas('2027-06-30'), [2027, 2028], 'hasta el 30 de junio es la 2026-27');
  assert.deepEqual(vivas('2026-07-01'), [2026, 2027, 2028], 'recién cambiada: la 2025-26 puede tener la última jornada sin bajar');
  assert.deepEqual(vivas('2026-09-30'), [2026, 2027, 2028]);
  assert.deepEqual(vivas('2026-10-01'), [2027, 2028]);
});

test('una petición colgada se corta y se usa la copia', async () => {
  const L = { id: 't_ref_colgada', footballData: { kind: 'extra', file: 'T_COLGADA.csv', league: 'MLS' } } as never;
  simularFetch(() => new Response(extra('MLS', [['05/12/2026', 'Uno', 'Dos', 1, 0]])));
  await ingestFootballData(L, [2027]);
  fijarTiempoPeticion(50);
  let conLimite = false;
  simularFetch((_url, init) => {
    conLimite = !!init?.signal;
    if (!init?.signal) return Promise.reject(new Error('sin límite de tiempo'));
    return new Promise((_, mal) => {
      const vivo = setTimeout(() => {}, 10_000); // el temporizador de la señal no mantiene vivo el proceso
      init.signal!.addEventListener('abort', () => {
        clearTimeout(vivo);
        mal(init.signal!.reason as Error);
      });
    });
  });
  try {
    let r!: Awaited<ReturnType<typeof ingestFootballData>>;
    const dicho = await conStderr(async () => (r = await ingestFootballData(L, [2027])));
    assert.ok(conLimite, 'la petición lleva límite de tiempo');
    assert.equal(r.matches, 1);
    assert.match(dicho, /T_COLGADA\.csv.*copia/);
  } finally {
    fijarTiempoPeticion(null);
    simularFetch(null);
  }
});

test('un fichero con filas pero ninguna de la liga pedida dice qué ligas trae', async () => {
  // Argentina tiene ARG.csv configurado y ningún resultado posterior a marzo de 2020: si la fuente
  // cambió el nombre de la liga, el filtro lo dejaba en 0 partidos sin decir nada.
  const L = { id: 't_ref_liga', footballData: { kind: 'extra', file: 'T_LIGA.csv', league: 'Primera División' } } as never;
  simularFetch(() => new Response(extra('Liga Rebautizada', [['05/12/2026', 'Uno', 'Dos', 1, 0]]) + extra('Copa', [['06/12/2026', 'Uno', 'Tres', 1, 0]]).split('\n').slice(1).join('\n')));
  try {
    let r!: Awaited<ReturnType<typeof ingestFootballData>>;
    const dicho = await conStderr(async () => (r = await ingestFootballData(L, [2027])));
    assert.equal(r.matches, 0);
    assert.match(dicho, /T_LIGA\.csv/);
    assert.match(dicho, /«Primera División»/);
    assert.match(dicho, /Copa, Liga Rebautizada/);
    // Si la liga está, no hay nada que decir.
    simularFetch(() => new Response(extra('Primera División', [['05/12/2026', 'Uno', 'Dos', 1, 0]]) + extra('Copa', [['06/12/2026', 'Uno', 'Tres', 1, 0]]).split('\n').slice(1).join('\n')));
    assert.equal(await conStderr(async () => (r = await ingestFootballData(L, [2027]))), '');
    assert.equal(r.matches, 1);
  } finally {
    simularFetch(null);
  }
});

test('Argentina: se leen los dos torneos de primera, con el nombre que la fuente les da ahora (24-dic)', async () => {
  // Visto en el ensayo con la fuente real: «Primera División» ya no está en ARG.csv, y la liga llevaba sin un solo
  // resultado desde marzo de 2020. Media temporada de 2021 a 2024 fue la «Copa de la Liga», con los mismos clubes.
  const { footballConfig } = await import('../../config.ts');
  const argentina = footballConfig.leagues.find((l) => l.id === 'argentina')!;
  const csv = (liga: string, filas: Parameters<typeof extra>[1]) => extra(liga, filas).split('\n').slice(1).join('\n');
  simularFetch(
    () =>
      new Response(
        extra('Liga Profesional', [['20/07/2026', 'Uno', 'Dos', 1, 0], ['21/07/2026', 'Tres', 'Cuatro', 2, 1]]) +
          csv('Copa De La Liga Profesional', [['10/02/2026', 'Dos', 'Uno', 1, 0]]) +
          csv('Primera Nacional', [['11/02/2026', 'Cinco', 'Seis', 3, 0]]),
      ),
  );
  try {
    let r!: Awaited<ReturnType<typeof ingestFootballData>>;
    const dicho = await conStderr(async () => (r = await ingestFootballData(argentina, [2026, 2027])));
    assert.equal(r.matches, 3);
    assert.equal(dicho, '');
    // Lo que hay en el fichero y no se lee queda dicho: así se ve el próximo cambio de nombre.
    assert.deepEqual(r.torneos, [
      { nombre: 'Copa De La Liga Profesional', partidos: 1, desde: '20260210', hasta: '20260210', leido: true },
      { nombre: 'Liga Profesional', partidos: 2, desde: '20260720', hasta: '20260721', leido: true },
      { nombre: 'Primera Nacional', partidos: 1, desde: '20260211', hasta: '20260211', leido: false },
    ]);
  } finally {
    simularFetch(null);
  }
});

test('si uno de los dos torneos pedidos desaparece del fichero, se dice aunque el otro siga', async () => {
  const L = { id: 't_ref_dos', footballData: { kind: 'extra', file: 'T_DOS.csv', league: ['Liga', 'Copa'] } } as never;
  simularFetch(() => new Response(extra('Liga', [['05/12/2026', 'Uno', 'Dos', 1, 0]])));
  try {
    let r!: Awaited<ReturnType<typeof ingestFootballData>>;
    assert.match(await conStderr(async () => (r = await ingestFootballData(L, [2027]))), /T_DOS\.csv: ninguna fila es de «Copa»; ligas en el fichero: Liga/);
    assert.equal(r.matches, 1);
  } finally {
    simularFetch(null);
  }
});

test('un club escrito de dos formas en la misma temporada («Colon Santa FE», «Colon Santa Fe») sigue siendo uno', async () => {
  // Visto en ARG.csv: las dos grafías elegían el mismo club, la guarda de «dos nombres para un id» las descartaba a
  // las dos, y el club quedaba partido. Eso paraba la publicación diaria de los siete deportes.
  const db = getDb();
  const liga = 't_ref_grafia';
  const L = { id: liga, footballData: { kind: 'extra', file: 'T_GRAFIA.csv', league: 'Liga' } } as never;
  const rivales = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho'];
  const equipo = db.prepare('INSERT INTO fb_teams (id, league, name) VALUES (?, ?, ?)');
  equipo.run('colon-de-santa-fe', liga, 'Colón de Santa Fe');
  for (const r of rivales) equipo.run(r, liga, r);
  const partido = db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES (?, 2027, ?, 'colon-de-santa-fe', ?, 2, 1, 'H')");
  rivales.forEach((r, i) => partido.run(liga, `2026120${i + 1}`, r));
  simularFetch(() => new Response(extra('Liga', rivales.map((r, i) => [`0${i + 1}/12/2026`, i % 2 ? 'Colon Santa FE' : 'Colon Santa Fe', r, 2, 1]))));
  try {
    const r = await ingestFootballData(L, [2027]);
    assert.deepEqual(r.creados, []);
    assert.equal(partidos(liga), 8, 'los mismos ocho partidos, sin doblar');
    assert.deepEqual(db.prepare('SELECT alias, team_id AS id FROM fb_team_aliases WHERE league = ? AND alias LIKE ? ORDER BY alias').all(liga, 'Colon%').map((x) => ({ ...x })), [
      { alias: 'Colon Santa FE', id: 'colon-de-santa-fe' },
      { alias: 'Colon Santa Fe', id: 'colon-de-santa-fe' },
    ]);
  } finally {
    simularFetch(null);
  }
});

test('si la pareja se repite en la temporada, el partido fechado un día después actualiza el suyo en vez de entrar otra vez', async () => {
  // Entraba en cada pasada y se juntaba después: una cuota que la fuente corregía no llegaba nunca (data-guardian).
  const db = getDb();
  const liga = 't_ref_repite';
  const L = { id: liga, footballData: { kind: 'extra', file: 'T_REPITE.csv', league: 'Liga' } } as never;
  for (const t of ['uno', 'dos']) db.prepare('INSERT INTO fb_teams (id, league, name) VALUES (?, ?, ?)').run(t, liga, t);
  const of = db.prepare("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES (?, 2027, ?, 'uno', 'dos', 1, 0, 'H')");
  of.run(liga, '20260905');
  of.run(liga, '20261205');
  const filas = (cuota: string) => extra('Liga', [['06/09/2026', 'uno', 'dos', 1, 0], ['06/12/2026', 'uno', 'dos', 1, 0]]).replaceAll('2.10', cuota);
  try {
    for (const cuota of ['2.10', '2.55']) {
      simularFetch(() => new Response(filas(cuota)));
      await ingestFootballData(L, [2027]);
      assert.deepEqual(db.prepare('SELECT match_date AS f, odds_home AS o FROM fb_matches WHERE league = ? ORDER BY 1').all(liga).map((x) => [x.f, x.o]), [['20260905', Number(cuota)], ['20261205', Number(cuota)]]);
    }
  } finally {
    simularFetch(null);
  }
});

test('dos partidos seguidos de la misma pareja y con el mismo marcador, los dos en el fichero, son dos', async () => {
  const L = { id: 't_ref_seguidos', footballData: { kind: 'extra', file: 'T_SEGUIDOS.csv', league: 'Liga' } } as never;
  simularFetch(() => new Response(extra('Liga', [['17/09/2026', 'Uno', 'Dos', 1, 1], ['20/09/2026', 'Uno', 'Dos', 1, 1]])));
  try {
    for (let i = 0; i < 2; i++) await ingestFootballData(L, [2027]);
    assert.equal(partidos('t_ref_seguidos'), 2);
  } finally {
    simularFetch(null);
  }
});
