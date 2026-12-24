// Un forfait no es un partido. ESPN lo da por «completed» con 2–0 (NCAA femenina: USC 2–0 Northwestern
// el 16/1/2025, UCLA 2–0 Northwestern el 12/1/2025…), y se guardaba como un partido jugado: el nocturno
// «Datos» fallaba con «13 partidos fuera de rango (15–200)», y cada uno entraba en los ratings como una
// victoria por 2 (docs/plans/nocturno-datos.md, fallo 7). Ningún equipo acaba un partido jugado con 0
// puntos. Payload sintético con la forma del calendario de ESPN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../test/setup.ts';

const { descargarEspn, parseSchedule } = await import('./espn.ts');
const { basketballConfig } = await import('../../config.ts');
const { fijarTiempoPeticion } = await import('../../oddsApi.ts');

const evento = (date: string, home: [string, string], away: [string, string]) => ({
  date,
  seasonType: { type: 2, name: 'Regular Season' },
  competitions: [
    {
      date,
      neutralSite: false,
      status: { type: { completed: true } },
      competitors: [
        { homeAway: 'home', team: { displayName: home[0] }, score: { value: Number(home[1]), displayValue: home[1] } },
        { homeAway: 'away', team: { displayName: away[0] }, score: home[1] === 'x' ? undefined : away[1] },
      ],
    },
  ],
});

test('un forfait (un equipo con 0 puntos) no se guarda como partido, y se dice', () => {
  const forfaits = new Set<string>();
  const games = parseSchedule(
    {
      events: [
        evento('2025-01-16T02:00Z', ['USC Trojans', '2'], ['Northwestern Wildcats', '0']),
        evento('2025-01-19T20:00Z', ['USC Trojans', '78'], ['Oregon Ducks', '61']),
        evento('2025-01-12T22:00Z', ['UCLA Bruins', '2'], ['Northwestern Wildcats', '0']),
      ],
    },
    2025,
    forfaits,
  );
  assert.deepEqual(games.map((g) => `${g.homeName} ${g.homePts}-${g.awayPts} ${g.awayName}`), ['USC Trojans 78-61 Oregon Ducks']);
  assert.equal(forfaits.size, 2);
});

test('sin el conjunto de forfaits, también se saltan (quien no pregunta no los recibe como partidos)', () => {
  const games = parseSchedule({ events: [evento('2025-01-16T02:00Z', ['USC Trojans', '2'], ['Northwestern Wildcats', '0'])] }, 2025);
  assert.equal(games.length, 0);
});

// 24-dic: cada calendario que fallaba era «sin partidos», sin contarlo ni volver a intentarlo.
const nba = basketballConfig.leagues.find((l) => l.id === 'nba')!;
const respuesta = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
const veinte = Array.from({ length: 20 }, (_, i) => ({ team: { id: String(i + 1), displayName: `Equipo ${i + 1}` } }));
const lista = (n: number) => respuesta({ sports: [{ leagues: [{ teams: veinte.slice(0, n) }] }] });
const REGULAR = { events: [evento('2027-01-10T00:00Z', ['Equipo 1', '100'], ['Equipo 2', '90'])] };

test('un 429 o un 5xx se reintenta un par de veces con una espera corta; un 404, no', async () => {
  const esperas: number[] = [];
  const vistas = new Map<string, number>();
  const f = (async (url: string) => {
    const u = String(url);
    if (u.endsWith('/teams')) return lista(3);
    const equipo = /\/teams\/(\d+)\//.exec(u)![1];
    const n = (vistas.get(u) ?? 0) + 1;
    vistas.set(u, n);
    if (equipo === '1') return n < 3 ? new Response('x', { status: n === 1 ? 429 : 503 }) : respuesta(REGULAR);
    if (equipo === '2') return new Response('x', { status: 404 });
    return new Response('x', { status: 503 });
  }) as unknown as typeof fetch;
  const d = await descargarEspn(nba, [2027], { fetch: f, esperar: async (ms) => void esperas.push(ms), log: () => undefined });
  assert.equal(d.games.length, 1, 'el tercer intento del equipo 1 trae su partido');
  assert.equal(d.fallidos, 2, 'el 404 y el 503 que no se recuperó');
  const primeros = [...vistas].filter(([u]) => !u.includes('seasontype=3'));
  assert.deepEqual(primeros.map(([, n]) => n), [3, 1, 3]);
  assert.ok(esperas.length > 0 && esperas.every((ms) => ms > 0 && ms <= 5_000), esperas.join(' '));
});

test('si fallan varios calendarios seguidos se deja la liga: no se insiste con los cientos que quedan', async () => {
  let peticiones = 0;
  const f = (async (url: string) => {
    if (String(url).endsWith('/teams')) return lista(20);
    peticiones++;
    return new Response('x', { status: 503 });
  }) as unknown as typeof fetch;
  await assert.rejects(descargarEspn(nba, [2025, 2026, 2027], { fetch: f, esperar: async () => undefined, log: () => undefined }), /seguidos.*503/);
  // Dos grupos de cuatro (con sus reintentos) y la postemporada del primero.
  assert.ok(peticiones <= 36, `${peticiones} peticiones de las 360 posibles`);
});

test('cada petición lleva un tiempo máximo: una conexión colgada no retiene la pasada', async () => {
  fijarTiempoPeticion(20);
  try {
    const f = ((url: string, init?: RequestInit) => {
      if (String(url).endsWith('/teams')) return Promise.resolve(lista(20));
      assert.ok(init?.signal, 'sin señal de tiempo');
      return new Promise((_, falla) => init!.signal!.addEventListener('abort', () => falla(init!.signal!.reason)));
    }) as unknown as typeof fetch;
    const vivo = setTimeout(() => undefined, 5_000); // el temporizador de AbortSignal no mantiene vivo el proceso
    await assert.rejects(descargarEspn(nba, [2026, 2027], { fetch: f, esperar: async () => undefined, log: () => undefined }), /seguidos/);
    clearTimeout(vivo);
  } finally {
    fijarTiempoPeticion(null);
  }
});

// 24-dic: el archivo no tenía ni un partido de playoffs de la NBA ni del torneo masculino de la NCAA
// (temporadas 2024–2026: 0): el calendario se pedía sin decir de qué parte de la temporada.
const conTipo = (date: string, home: string, away: string, tipo: number | null) => {
  const { seasonType: _, ...resto } = evento(date, [home, '100'], [away, '90']);
  return tipo === null ? resto : { ...resto, seasonType: { type: tipo } };
};
const espn = (n: number, calendario: (equipo: string, tipo: string | null, season: string) => Response) => {
  const pedidas: string[] = [];
  const f = (async (url: string) => {
    if (String(url).endsWith('/teams')) return lista(n);
    const u = new URL(String(url));
    const equipo = /\/teams\/(\d+)\//.exec(u.pathname)![1];
    pedidas.push(`${equipo}:${u.searchParams.get('season')}:${u.searchParams.get('seasontype')}`);
    return calendario(equipo, u.searchParams.get('seasontype'), u.searchParams.get('season')!);
  }) as unknown as typeof fetch;
  return { f, pedidas };
};

test('se piden la temporada regular y la postemporada de cada equipo, y se juntan sin repetir', async () => {
  const { f, pedidas } = espn(2, (_equipo, tipo) =>
    respuesta({ events: tipo === '3' ? [conTipo('2026-04-20T00:00Z', 'Equipo 1', 'Equipo 2', 3), conTipo('2026-04-22T00:00Z', 'Equipo 2', 'Equipo 1', 3)] : [conTipo('2026-01-10T00:00Z', 'Equipo 1', 'Equipo 2', 2)] }),
  );
  const d = await descargarEspn(nba, [2026], { fetch: f, esperar: async () => undefined, log: () => undefined });
  assert.deepEqual(pedidas, ['1:2026:2', '2:2026:2', '1:2026:3', '2:2026:3']);
  assert.deepEqual(d.games.map((g) => [g.date, g.isPlayoff]), [['20260110', false], ['20260420', true], ['20260422', true]]);
  assert.equal(d.fallidos, 0);
});

test('isPlayoff es lo que dice cada partido, aunque ESPN no haga caso de lo pedido; si no lo dice, la parte que se pidió', async () => {
  const { f } = espn(1, (_equipo, tipo) =>
    respuesta({
      events:
        tipo === '3'
          ? [conTipo('2026-01-10T00:00Z', 'Equipo 1', 'Equipo 2', 2), conTipo('2026-01-12T00:00Z', 'Equipo 1', 'Equipo 3', 2), conTipo('2026-04-20T00:00Z', 'Equipo 1', 'Equipo 4', null)]
          : [conTipo('2026-01-10T00:00Z', 'Equipo 1', 'Equipo 2', null)],
    }),
  );
  const d = await descargarEspn(nba, [2026], { fetch: f, esperar: async () => undefined, log: () => undefined });
  assert.deepEqual(d.games.map((g) => [g.date, g.isPlayoff]), [['20260110', false], ['20260112', false], ['20260420', true]]);
});

test('una postemporada que no contesta se cuenta aparte: no es un calendario fallido ni deja la liga, y deja de esperarse', async () => {
  const esperas: number[] = [];
  const lineas: string[] = [];
  const { f, pedidas } = espn(20, (equipo, tipo) =>
    tipo === '3' ? new Response('x', { status: 503 }) : respuesta({ events: [conTipo('2026-12-10T00:00Z', `Equipo ${equipo}`, 'Equipo 21', 2)] }),
  );
  const d = await descargarEspn(nba, [2027], { fetch: f, esperar: async (ms) => void esperas.push(ms), log: (l) => lineas.push(l) });
  assert.equal(d.games.length, 20);
  assert.equal(d.fallidos, 0);
  assert.equal(d.fallidosPostemporada, 20, 'los que ya no se preguntan también faltan');
  assert.equal(pedidas.filter((p) => p.endsWith(':2')).length, 20, 'la temporada regular, de todos');
  assert.equal(new Set(pedidas.filter((p) => p.endsWith(':3'))).size, 8, 'dos grupos de cuatro y se deja: colgada, cada grupo son 30 s');
  assert.ok(lineas.some((l) => /20 calendario\(s\) de postemporada sin respuesta/.test(l)), lineas.join('\n'));
  assert.ok(!lineas.some((l) => /\d calendario\(s\) sin respuesta/.test(l)));
});

test('los equipos se piden de cuatro en cuatro, y el resultado no depende de quién conteste antes (24-dic)', async () => {
  let enVuelo = 0;
  let maximo = 0;
  const { f } = espn(10, (equipo) => respuesta({ events: [conTipo('2026-12-10T00:00Z', `Equipo ${equipo}`, 'Equipo 21', 2)] }));
  const lento = (async (u: string) => {
    if (String(u).endsWith('/teams')) return f(u);
    maximo = Math.max(maximo, ++enVuelo);
    const equipo = Number(/\/teams\/(\d+)\//.exec(String(u))![1]);
    await new Promise((ok) => setTimeout(ok, (11 - equipo) * 2)); // el primero, el más lento
    enVuelo--;
    return f(u);
  }) as unknown as typeof fetch;
  const d = await descargarEspn(nba, [2027], { fetch: lento, esperar: async () => undefined, log: () => undefined });
  assert.equal(maximo, 4);
  assert.deepEqual(d.games.map((g) => g.homeName), Array.from({ length: 10 }, (_, i) => `Equipo ${i + 1}`));
});
