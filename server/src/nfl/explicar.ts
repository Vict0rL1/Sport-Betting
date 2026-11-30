// El resumen de la tarjeta de la NFL: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, exacto, exactoSigno, explica, int, miles, porc, resumen, signo, txt, type ExplicacionConTexto, type Resumen } from '../explicaciones/index.ts';
import type { NafMarket } from './predict.ts';

export interface DatosResumenNfl {
  margenEsperado: number;
  local: string;
  puntosLocal: number;
  puntosVisitante: number;
  /** El marcador más probable, si lo hay. */
  marcador: { label: string; probability: number } | undefined;
  /** Probabilidad de acabar por 3 o por 7, a favor de cualquiera. */
  pNumerosClave: number;
  totalEsperado: number;
  lineaTotal: number;
  pOver: number;
  pfLocal: number;
  pfVisitante: number;
  paLocal: number;
  paVisitante: number;
  neutral: boolean;
  /** La ventaja de campo, ya en puntos. */
  campoPuntos: number;
  mercado: NafMarket | null;
  h2h: { total: number; homeWins: number; awayWins: number; ties: number };
  ganador: string;
  pGanador: number;
}

export function resumenNfl(d: DatosResumenNfl): Resumen {
  const bullets: ExplicacionConTexto[] = [
    explica('nfl.margen', { margen: signo(d.margenEsperado, 1), local: txt(d.local), puntosLocal: dec(d.puntosLocal, 1), puntosVisitante: dec(d.puntosVisitante, 1) }),
    explica('nfl.marcador', { marcador: txt(d.marcador?.label ?? '—'), p: porc(d.marcador?.probability ?? 0) }),
    explica('nfl.numerosClave', { p: porc(d.pNumerosClave) }),
    explica('nfl.total', {
      total: dec(d.totalEsperado, 1),
      linea: exacto(d.lineaTotal),
      pOver: porc(d.pOver),
      aFavorLocal: dec(d.pfLocal, 1),
      aFavorVisitante: dec(d.pfVisitante, 1),
      enContraLocal: dec(d.paLocal, 1),
      enContraVisitante: dec(d.paVisitante, 1),
    }),
    explica(d.neutral ? 'nfl.campoNeutral' : 'nfl.campo', { puntos: dec(d.campoPuntos, 1) }),
  ];
  const market = d.mercado;
  if (market) {
    // The wording says WHERE the number came from, because the two are not equally
    // strong evidence and the reader should not have to guess which one they got.
    bullets.push(
      market.odds && market.overround != null
        ? explica('nfl.mercado.cuotas', { p: porc(market.home), cuotaLocal: exacto(market.odds.home), cuotaVisitante: exacto(market.odds.away), margen: porc(market.overround - 1) })
        : explica('nfl.mercado.linea', { p: porc(market.home), linea: exactoSigno(market.line!), n: miles(7276), brierMercado: dec(0.2115, 4), brierModelo: dec(0.218, 4) }),
    );
  }
  const h2h = d.h2h;
  if (h2h.total > 0) {
    const base = { victoriasLocal: int(h2h.homeWins), victoriasVisitante: int(h2h.awayWins), n: int(h2h.total) };
    bullets.push(h2h.ties ? explica('nfl.h2hEmpates', { ...base, empates: int(h2h.ties) }) : explica('nfl.h2h', base));
  }
  return resumen(explica('nfl.titular', { ganador: txt(d.ganador), p: porc(d.pGanador), marcador: txt(d.marcador?.label ?? '—') }), bullets);
}
