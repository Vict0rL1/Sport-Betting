// ¿Qué temporadas acabadas se quedaron sin su postemporada?
//
// El archivo no tenía ni un partido de playoffs de la NBA ni del torneo masculino de la NCAA, y ninguna
// comprobación lo decía (24-dic): las predicciones de esos partidos no se resuelven y los ratings no los
// ven. Es un aviso y no un fallo: depende de lo que dé la fuente, y no debe parar la publicación diaria.

export interface TemporadaConPostemporada {
  league: string;
  /** Año en que ACABA (la NBA 2025-26 es 2026). */
  season: number;
  postemporada: number;
}

/** Postemporadas que no se jugaron: no falta nada. */
const SIN_JUGAR: ReadonlySet<string> = new Set(['ncaab|2020']); // COVID: el torneo se canceló

/** «liga temporada» de cada una acabada sin un solo partido de postemporada. */
export function temporadasSinPostemporada(filas: TemporadaConPostemporada[], hoy = new Date()): string[] {
  const ultima = new Map<string, number>();
  for (const f of filas) ultima.set(f.league, Math.max(ultima.get(f.league) ?? 0, f.season));
  // Acabada: ya hay otra después, o es agosto o más tarde del año en que acaba (la NBA cierra en junio).
  const acabada = (f: TemporadaConPostemporada) => f.season < ultima.get(f.league)! || hoy.getTime() >= Date.UTC(f.season, 7, 1);
  return filas.filter((f) => f.postemporada === 0 && acabada(f) && !SIN_JUGAR.has(`${f.league}|${f.season}`)).map((f) => `${f.league} ${f.season}`);
}
