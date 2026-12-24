// Las correlaciones de la cartera, una línea por motivo. Las de «misma liga y jornada» comparten la misma
// cifra medida: salían repetidas cinco veces, sin decir entre qué apuestas y en español siempre (24-dic).
export interface Enlace {
  a: string;
  b: string;
  rho: number;
}
export interface GrupoDeEnlaces {
  rho: number;
  mismaJornada: boolean;
  pares: [string, string][];
}

/** `usado`: la correlación que se aplica entre partidos de una misma liga y jornada (viene en la respuesta). */
export function agruparEnlaces(enlaces: readonly Enlace[], usado: number): GrupoDeEnlaces[] {
  const out: GrupoDeEnlaces[] = [];
  for (const e of enlaces) {
    const mismaJornada = e.rho === usado;
    const ya = mismaJornada ? out.find((g) => g.mismaJornada) : undefined;
    if (ya) ya.pares.push([e.a, e.b]);
    else out.push({ rho: e.rho, mismaJornada, pares: [[e.a, e.b]] });
  }
  return out;
}
