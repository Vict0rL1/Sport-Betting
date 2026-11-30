// Deriva reciente: ¿el modelo está acertando EN VIVO peor de lo que su backtest promete?
//
// Las últimas VENTANA predicciones resueltas, su log loss medio contra el del backtest de
// referencia (experiments/backtest_metrics.json). Se declara deriva solo si es peor por
// más de dos errores típicos: con 100 partidos, el log loss de un modelo sano se mueve
// ±0,02 por azar, y llamar «deriva» a eso sería cambiar de opinión con cada racha.
// No abstiene: recorta el importe (ver trust/decision.ts).

import { explica, sinTexto, txt, type Explicacion, type ExplicacionConTexto } from '../explicaciones/index.ts';
const conTexto = (e: ExplicacionConTexto) => ({ texto: e.texto, explicacion: sinTexto(e) });
import { publicacionesResueltas } from '../evaluation/live.ts';
import { leerMetricasBacktest } from '../evaluation/report.ts';
import type { SportId } from '../sports.ts';

export const VENTANA = 100;

export interface Deriva {
  sport: SportId;
  n: number;
  logLossReciente: number | null;
  logLossBacktest: number | null;
  errorTipico: number | null;
  deriva: boolean;
  texto: string;
  explicacion?: Explicacion;
}

export function derivaReciente(sport: SportId): Deriva {
  const base = leerMetricasBacktest()[sport]?.logLoss ?? null;
  // Lo PUBLICADO, no lo evaluado (revisión quant de B1): este aviso recorta los importes del banco de
  // papel y de las estrategias, que apuestan al publicar con la cuota de ese momento.
  let xs: { p: number[]; y: number }[] = [];
  try {
    xs = publicacionesResueltas(sport).slice(-VENTANA).map((x) => ({ p: x.p, y: x.y }));
  } catch {
    xs = [];
  }
  const ll = xs.map((x) => -Math.log(Math.max(x.p[x.y], 1e-15)));
  const n = ll.length;
  if (n < VENTANA || base == null) {
    return { sport, n, logLossReciente: null, logLossBacktest: base, errorTipico: null, deriva: false, ...conTexto(explica('confianza.deriva.sinMuestra', { n: txt(String(n)), ventana: txt(String(VENTANA)) })) };
  }
  const m = ll.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(ll.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  const se = sd / Math.sqrt(n);
  const deriva = m - base > 2 * se;
  return {
    sport, n, logLossReciente: m, logLossBacktest: base, errorTipico: se, deriva,
    // Con toFixed y no con el formato de cifras: la frase siempre lo escribió así (y assess.ts la reconoce por «log loss»).
    ...conTexto(deriva
      ? explica('confianza.deriva.si', { n: txt(String(n)), m: txt(m.toFixed(3)), base: txt(base.toFixed(3)) })
      : explica('confianza.deriva.no', { m: txt(m.toFixed(3)), base: txt(base.toFixed(3)) })),
  };
}
