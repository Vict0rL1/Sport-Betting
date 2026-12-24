// Un club que las dos fuentes llaman distinto en la MISMA temporada, y sus partidos contados dos veces.
//
// `clubesPartidos` une a un club que cambia de nombre entre temporadas; dos ids que coinciden en una los deja
// aparte, porque suelen ser dos clubes. Y football-data se empareja por fecha y marcador (`emparejarNombres`),
// pero fecha en hora británica: en América, muchos partidos caen un día después que en openfootball y los votos
// salen mezclados. Resultado, con los datos reales del 24-dic: en la Liga MX, ocho clubes dobles («toluca» y
// «deportivo-toluca») y unos 600 partidos repetidos, que contaban dos veces en el Elo de sus rivales.
//
// Aquí decide el CALENDARIO entero: dos ids son un club si, en las temporadas que comparten, casi todos los
// partidos de uno están en el otro (mismo lado, mismo marcador, un día de diferencia como mucho), son al menos
// ocho, y no se han enfrentado nunca. Dos clubes distintos coinciden así en uno de cada veinte partidos.
//
// Se queda el id de football-data, el que tiene las cuotas: es el de los partidos de ahora, las predicciones y el
// libro mayor. No «el más reciente»: con las dos fuentes al día cambiaría de una noche a otra. De un partido repetido se queda la fila de openfootball (la fecha del estadio)
// con lo que solo tenía la otra.

import { getDb } from '../../db.ts';
import { unirClubes, type Fusion } from './clubesPartidos.ts';

const COINCIDEN = 0.8;
const MINIMO = 8;
/**
 * El mismo cruce, en el mismo campo y con el mismo marcador, a esta distancia, es el mismo partido contado por las dos
 * fuentes. Dos filas de football-data (con cuotas las dos) son dos partidos: en la MLS de 2020, sin viajes, varias
 * parejas jugaron dos veces en tres días en el mismo campo.
 */
const DIAS_MISMO_PARTIDO = 3;

interface Partido {
  id: number;
  season: number;
  dia: number;
  h: string;
  a: string;
  gl: number;
  gv: number;
  cuotas: number;
}

function partidosDe(league: string): Partido[] {
  return (
    getDb()
      .prepare(
        `SELECT id, season, match_date AS f, home_id AS h, away_id AS a, home_goals AS gl, away_goals AS gv, odds_source IS NOT NULL AS cuotas
           FROM fb_matches WHERE league = ? ORDER BY match_date, id`,
      )
      .all(league) as unknown as (Partido & { f: string })[]
  ).map((m) => ({ ...m, dia: Date.UTC(Number(m.f.slice(0, 4)), Number(m.f.slice(4, 6)) - 1, Number(m.f.slice(6, 8))) / 86_400_000 }));
}

/** Todas las parejas de ids con el mismo calendario; una dudosa es la que comparte id con otra. */
function parejas(league: string): (Omit<Fusion, 'hueco'> & { dudosa: boolean })[] {
  const partidos = partidosDe(league);
  /** Por club y temporada: sus partidos, y los mismos por «lado|marcador» para buscar gemelos. */
  const suyos = new Map<string, Map<number, { dia: number; que: string }[]>>();
  const rivales = new Set<string>();
  const ultimo = new Map<string, number>();
  const conCuotas = new Map<string, number>();
  for (const m of partidos) {
    rivales.add(`${m.h}|${m.a}`).add(`${m.a}|${m.h}`);
    for (const [t, lado] of [[m.h, 'L'], [m.a, 'V']] as const) {
      const porTemporada = suyos.get(t) ?? new Map<number, { dia: number; que: string }[]>();
      porTemporada.set(m.season, [...(porTemporada.get(m.season) ?? []), { dia: m.dia, que: `${lado}|${m.gl}|${m.gv}` }]);
      suyos.set(t, porTemporada);
      ultimo.set(t, m.dia);
      conCuotas.set(t, (conCuotas.get(t) ?? 0) + m.cuotas);
    }
  }
  const ids = [...suyos.keys()].sort();
  const vistas: { x: string; y: string }[] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const [x, y] = [ids[i], ids[j]];
      if (rivales.has(`${x}|${y}`)) continue;
      let iguales = 0;
      let posibles = 0;
      for (const [season, deX] of suyos.get(x)!) {
        const libres = [...(suyos.get(y)!.get(season) ?? [])];
        if (!libres.length) continue;
        posibles += Math.min(deX.length, libres.length);
        for (const p of deX) {
          const k = libres.findIndex((q) => q.que === p.que && Math.abs(q.dia - p.dia) <= 1);
          if (k >= 0) {
            libres.splice(k, 1);
            iguales++;
          }
        }
      }
      if (iguales >= MINIMO && iguales >= COINCIDEN * posibles) vistas.push({ x, y });
    }
  }
  const nombres = new Map((getDb().prepare('SELECT id, name FROM fb_teams WHERE league = ?').all(league) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
  const veces = (t: string) => vistas.filter((p) => p.x === t || p.y === t).length;
  return vistas.map(({ x, y }) => {
    const [viejo, nuevo] = (conCuotas.get(x)! - conCuotas.get(y)! || ultimo.get(x)! - ultimo.get(y)!) < 0 ? [x, y] : [y, x];
    return { league, viejo, nuevo, nombreViejo: nombres.get(viejo) ?? viejo, nombreNuevo: nombres.get(nuevo) ?? nuevo, dudosa: veces(x) > 1 || veces(y) > 1 };
  });
}

/** Las que se unen (sin tocar nada). Con tres candidatos no se decide. */
export const clubesDoblados = (league: string): Omit<Fusion, 'hueco'>[] =>
  parejas(league)
    .filter((p) => !p.dudosa)
    .map(({ league: liga, viejo, nuevo, nombreViejo, nombreNuevo }) => ({ league: liga, viejo, nuevo, nombreViejo, nombreNuevo }));
/** Las que no se deciden solas: verify:data las dice. */
export const parejasDudosas = (league: string): string[] =>
  parejas(league)
    .filter((p) => p.dudosa)
    .map((p) => `${p.viejo} y ${p.nuevo}`);

/** [el que se queda, el que sobra] de cada partido repetido, leyendo los ids viejos como los nuevos. */
function repetidos(league: string, ids: Map<string, string> = new Map()): [Partido, Partido][] {
  const vistos = new Map<string, Partido>();
  const out: [Partido, Partido][] = [];
  for (const m of partidosDe(league)) {
    const k = `${ids.get(m.h) ?? m.h}|${ids.get(m.a) ?? m.a}|${m.gl}|${m.gv}`;
    const antes = vistos.get(k);
    if (!antes || m.dia - antes.dia > DIAS_MISMO_PARTIDO || (antes.cuotas && m.cuotas)) {
      vistos.set(k, m);
      continue;
    }
    const [queda, sobra] = antes.cuotas && !m.cuotas ? [m, antes] : [antes, m];
    out.push([queda, sobra]);
    vistos.set(k, queda);
  }
  return out;
}

/** Cuántos partidos de la liga están dos veces. */
export const partidosDoblados = (league: string): number => repetidos(league).length;

/** El mismo cruce y campo a tres días o menos con OTRO marcador: las fuentes no coinciden, y no se elige una. */
export function crucesContradictorios(league: string): string[] {
  const dia = (m: Partido) => new Date(m.dia * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
  const antes = new Map<string, Partido>();
  const out: string[] = [];
  for (const m of partidosDe(league)) {
    const k = `${m.h}|${m.a}`;
    const p = antes.get(k);
    if (p && m.dia - p.dia <= DIAS_MISMO_PARTIDO && p.cuotas !== m.cuotas && (p.gl !== m.gl || p.gv !== m.gv)) out.push(`${dia(p)} ${m.h}–${m.a} ${p.gl}-${p.gv} y ${dia(m)} ${m.gl}-${m.gv}`);
    antes.set(k, m);
  }
  return out;
}

/** Une los clubes dobles y junta sus partidos repetidos, en una transacción. */
export function unificarClubesDoblados(league: string): { clubes: Omit<Fusion, 'hueco'>[]; partidos: number } {
  const clubes = clubesDoblados(league);
  const pares = repetidos(league, new Map(clubes.map((f) => [f.viejo, f.nuevo])));
  if (!clubes.length && !pares.length) return { clubes, partidos: 0 };
  const db = getDb();
  const fijas = new Set(['id', 'league', 'season', 'match_date', 'home_id', 'away_id', 'home_goals', 'away_goals', 'result']);
  const datos = (db.prepare('PRAGMA table_info(fb_matches)').all() as { name: string }[]).map((c) => c.name).filter((c) => !fijas.has(c));
  const completar = db.prepare(`UPDATE fb_matches SET ${datos.map((c) => `${c} = COALESCE(${c}, (SELECT o.${c} FROM fb_matches o WHERE o.id = ?1))`).join(', ')} WHERE id = ?2`);
  const borrar = db.prepare('DELETE FROM fb_matches WHERE id = ?');
  db.exec('BEGIN');
  try {
    // Los partidos antes que los clubes: al cambiar el id, dos filas del mismo día chocarían y se perdería una.
    for (const [queda, sobra] of pares) {
      completar.run(sobra.id, queda.id);
      borrar.run(sobra.id);
    }
    unirClubes(league, clubes);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { clubes, partidos: pares.length };
}
