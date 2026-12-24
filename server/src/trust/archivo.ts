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
import { explica, int, sinTexto, txt } from '../explicaciones/index.ts';
import { ultimoResultadoDe } from '../monitoring/vencidas.ts';
import type { SportId } from '../sports.ts';
import type { Ood } from './types.ts';

const MARGEN_DIAS = 30;
/** La pausa más larga observada (días), 2021-2026. Las del fútbol europeo van de 75 a 105. */
const PAUSA: Record<SportId, { normal: number; competicion?: Record<string, number> }> = {
  tennis: { normal: 36 },
  football: { normal: 112, competicion: { brasileirao: 153 } },
  basketball: { normal: 240, competicion: { nba: 198, wnba: 230, ncaaw: 224 } },
  baseball: { normal: 186 },
  nfl: { normal: 214 },
  nhl: { normal: 118 },
  ufc: { normal: 42 },
};

export const pausaMaxima = (sport: SportId, competicion: string): number => (PAUSA[sport].competicion?.[competicion] ?? PAUSA[sport].normal) + MARGEN_DIAS;

/** Fuera de distribución, grave (no se apuesta): el archivo de la competición acabó hace más de una pausa normal. */
export function archivoCaducado(sport: SportId, competicion: string, now: Date = new Date()): Ood | null {
  const ultimo = ultimoResultadoDe(sport, competicion);
  if (!ultimo) return null; // sin archivo no hay rating ni predicción que juzgar
  const dias = Math.floor((now.getTime() - Date.parse(`${ultimo}T00:00:00Z`)) / 86_400_000);
  if (!(dias > pausaMaxima(sport, competicion))) return null;
  const e = explica('confianza.ood.archivoCaducado', { fecha: txt(ultimo), meses: int(Math.round(dias / 30)) });
  return { grave: true, texto: e.texto, explicacion: sinTexto(e) };
}
