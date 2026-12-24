// Un equipo con cero partidos: ¿un id huérfano o una franquicia que todavía no ha jugado?
//
// La comprobación nació con una franquicia partida en dos («Lakers» de una fuente y «Los Angeles
// Lakers» de otra): uno de los dos ids se queda sin partidos. Pero las ligas también estrenan equipos,
// y salen en la lista oficial meses antes de jugar: Houston Comets (WNBA) paró la publicación diaria de
// los siete deportes once días (24-dic). Un equipo nuevo se distingue porque su nombre no comparte ninguna
// palabra con el de uno que sí juega. Una expansión en una ciudad que ya tiene equipo se parará hasta que
// alguien la mire: entre eso y publicar una franquicia partida en dos, se prefiere parar.

export interface EquipoConPartidos {
  league: string;
  id: string;
  name: string;
  n: number;
}

/** Ligas con franquicias, no con ascensos: aquí un equipo sin partidos puede ser uno nuevo. */
const CERRADAS = new Set(['nba', 'wnba', 'mlb', 'nfl', 'nhl']);
/** Más a la vez en una liga no son una expansión: es la fuente, que ha cambiado los nombres. */
const NUEVOS_MAX = 2;

const palabras = (s: string): Set<string> =>
  new Set(s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
/** Palabras de muchas ciudades: compartir solo «New» o «San» no dice que sea el mismo equipo. */
const COMUNES = new Set(['new', 'san', 'los', 'las', 'la', 'st', 'the', 'city', 'golden', 'state']);
const comparten = (a: Set<string>, b: Set<string>): boolean => [...b].some((x) => a.has(x) && !COMUNES.has(x));

/** `conSemilla`: `liga|id` de los recién ascendidos con rating trasplantado (football/promotion.ts). */
export function equiposSinPartidos(filas: EquipoConPartidos[], conSemilla: ReadonlySet<string> = new Set()): { huerfanos: string[]; nuevos: string[] } {
  const huerfanos: string[] = [];
  const nuevos: string[] = [];
  const porLiga = new Map<string, EquipoConPartidos[]>();
  for (const f of filas) porLiga.set(f.league, [...(porLiga.get(f.league) ?? []), f]);
  for (const [liga, equipos] of porLiga) {
    const sin = equipos.filter((f) => f.n === 0 && !conSemilla.has(`${liga}|${f.id}`));
    const conPartidos = equipos.filter((f) => f.n > 0).map((f) => palabras(f.name));
    const candidatos = sin.filter((f) => {
      const p = palabras(f.name);
      return CERRADAS.has(liga) && p.size > 0 && !conPartidos.some((q) => comparten(p, q));
    });
    const sonNuevos = candidatos.length <= NUEVOS_MAX;
    for (const f of sin) (sonNuevos && candidatos.includes(f) ? nuevos : huerfanos).push(f.id);
  }
  return { huerfanos, nuevos };
}
