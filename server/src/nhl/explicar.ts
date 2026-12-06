// El resumen de la tarjeta de la NHL: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, explica, int, porc, resumen, txt, type Resumen } from '../explicaciones/index.ts';
import { nombreDe } from './equipos.ts';

export interface DatosResumenNhl {
  eloLocal: number;
  eloVisitante: number;
  campo: number;
  golesLocal: number;
  golesVisitante: number;
  /** Probabilidad de llegar empatados al final de los 60 minutos. */
  pEmpate: number;
  totalEsperado: number;
  linea: number;
  pMas: number;
  /** El mercado sin margen para el local, o null sin precio. */
  pMercadoLocal: number | null;
  pModeloLocal: number;
  favId: string;
  pFav: number;
}

export function resumenNhl(d: DatosResumenNhl): Resumen {
  const bullets = [
    explica('nhl.elo', { local: int(d.eloLocal), visitante: int(d.eloVisitante), campo: int(d.campo) }),
    explica('nhl.goles', { golesLocal: dec(d.golesLocal, 2), golesVisitante: dec(d.golesVisitante, 2), pEmpate: porc(d.pEmpate) }),
    explica('nhl.total', { total: dec(d.totalEsperado, 2), linea: dec(d.linea, Number.isInteger(d.linea) ? 0 : 1), pMas: porc(d.pMas) }),
  ];
  if (d.pMercadoLocal != null) bullets.push(explica('nhl.mercado', { pMercado: porc(d.pMercadoLocal), pModelo: porc(d.pModeloLocal) }));
  return resumen(explica('nhl.titular', { fav: txt(nombreDe(d.favId)), p: porc(d.pFav) }), bullets);
}
