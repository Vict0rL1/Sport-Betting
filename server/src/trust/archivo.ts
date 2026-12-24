// ¿El archivo de resultados de ESTA competición llega hasta esta temporada?
//
// EL FALLO (24-dic): la frescura se medía por deporte. Con la Premier al día, la liga argentina —cuyo archivo
// acaba en marzo de 2020— decía «Resultados al día» y se apostaba en ella. El tenis (enero de 2026) y la MLB
// solo perdían diez puntos de calidad. Un rating de hace una temporada no sabe quién juega hoy, y además esa
// apuesta no se podría liquidar: la fuente que tendría que traer el resultado es la que está parada.
//
// Mientras dura una pausa normal no se dice nada: el límite de cada competición es su pausa más larga entre
// dos resultados desde 2021, medida en el archivo, más un mes. Los atrasos de días o semanas en plena
// temporada los frena monitoring/vencidas.ts, que exige partidos jugados que la fuente no tiene.
import { getDb } from '../db.ts';
import { explica, int, sinTexto, txt } from '../explicaciones/index.ts';
import type { SportId } from '../sports.ts';
import type { Ood } from './types.ts';

/** Dónde está la fecha de cada resultado. Directo por el índice (liga, fecha): se mira en cada tarjeta. */
const TABLA: Record<SportId, { tabla: string; fecha: string; liga: string | null }> = {
  tennis: { tabla: 'matches', fecha: 'tourney_date', liga: 'tour' },
  football: { tabla: 'fb_matches', fecha: 'match_date', liga: 'league' },
  basketball: { tabla: 'bb_games', fecha: 'game_date', liga: 'league' },
  baseball: { tabla: 'bsb_games', fecha: 'game_date', liga: 'league' },
  nfl: { tabla: 'naf_games', fecha: 'game_date', liga: 'league' },
  nhl: { tabla: 'nhl_games', fecha: 'game_date', liga: null },
  ufc: { tabla: 'ufc_fights', fecha: 'fecha', liga: null },
};

/** El último resultado guardado de una competición (YYYY-MM-DD), o el n-ésimo contando desde el final; null si no hay. */
export function ultimoResultadoDe(sport: SportId, competicion: string, desdeElFinal = 0): string | null {
  const t = TABLA[sport];
  try {
    const r = getDb()
      .prepare(`SELECT ${t.fecha} AS u FROM ${t.tabla}${t.liga ? ` WHERE ${t.liga} = ?` : ''} ORDER BY ${t.fecha} DESC LIMIT 1 OFFSET ${Math.trunc(desdeElFinal)}`)
      .get(...(t.liga ? [competicion] : [])) as { u: string } | undefined;
    const m = r ? /^(\d{4})-?(\d{2})-?(\d{2})/.exec(r.u) : null;
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  } catch {
    return null;
  }
}

/**
 * Un resultado suelto no vuelve a poner al día un archivo parado: cuenta el vigésimo desde el final. En un
 * estreno normal ese es del final de la temporada anterior, dentro de la pausa.
 */
const ASENTADOS = 20;

const MARGEN_DIAS = 30;
/**
 * La pausa más larga observada (días), 2021-2026. Las del fútbol europeo van de 75 a 105. En la NFL, la NHL y la
 * WNBA, algo más: en su estreno el vigésimo desde el final aún es de antes de las eliminatorias (revisión quant).
 */
const PAUSA: Record<SportId, { normal: number; competicion?: Record<string, number> }> = {
  tennis: { normal: 36 },
  football: { normal: 112, competicion: { brasileirao: 153 } },
  basketball: { normal: 240, competicion: { nba: 198, wnba: 235, ncaaw: 224 } },
  baseball: { normal: 186 },
  nfl: { normal: 225 },
  nhl: { normal: 125 },
  ufc: { normal: 42 },
};

export const pausaMaxima = (sport: SportId, competicion: string): number => (PAUSA[sport].competicion?.[competicion] ?? PAUSA[sport].normal) + MARGEN_DIAS;

/** Fuera de distribución, grave (no se apuesta): el archivo de la competición acabó hace más de una pausa normal. */
export function archivoCaducado(sport: SportId, competicion: string, now: Date = new Date()): Ood | null {
  const ultimo = ultimoResultadoDe(sport, competicion, ASENTADOS - 1) ?? ultimoResultadoDe(sport, competicion);
  if (!ultimo) return null; // sin archivo no hay rating ni predicción que juzgar
  const dias = Math.floor((now.getTime() - Date.parse(`${ultimo}T00:00:00Z`)) / 86_400_000);
  if (!(dias > pausaMaxima(sport, competicion))) return null;
  const e = explica('confianza.ood.archivoCaducado', { fecha: txt(ultimo), meses: int(Math.round(dias / 30)) });
  return { grave: true, texto: e.texto, explicacion: sinTexto(e) };
}
