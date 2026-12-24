// El resumen de la tarjeta de la UFC: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, explica, int, porc, resumen, txt, type ExplicacionConTexto, type Resumen } from '../explicaciones/index.ts';
import type { UfcFighterInfo } from './repo.ts';
import type { UfcFactor } from './predict.ts';

export interface DatosResumenUfc {
  /** Los dos luchadores, en el orden de la predicción (A es «local»). */
  A: UfcFighterInfo;
  B: UfcFighterInfo;
  factors: UfcFactor[];
  /** Probabilidad de que gane A. */
  p: number;
  /** El mercado sin margen para A, o null sin precio. */
  pMercadoA: number | null;
}

export function resumenUfc({ A, B, factors, p, pMercadoA }: DatosResumenUfc): Resumen {
  // Los dos rasgos que más empujan, dichos en claro.
  const fuertes = [...factors].filter((f) => Math.abs(f.pp) >= 0.5).sort((a, b) => Math.abs(b.pp) - Math.abs(a.pp));
  const frase = (f: UfcFactor): ExplicacionConTexto => {
    const comun = { quien: txt(f.pp > 0 ? A.name : B.name), pp: dec(Math.abs(f.pp), 1) };
    if (f.key === 'elo') return explica('ufc.factor.elo', { ...comun, eloA: int(A.elo), eloB: int(B.elo) });
    if (f.key === 'record') return explica('ufc.factor.record', { ...comun, victoriasA: int(A.record.wins), derrotasA: int(A.record.losses), victoriasB: int(B.record.wins), derrotasB: int(B.record.losses) });
    if (f.key === 'edad' && f.diff != null) return explica('ufc.factor.edad', { ...comun, joven: txt(f.diff < 0 ? A.name : B.name), anios: dec(Math.abs(f.diff), 1) });
    if (f.key === 'alcance' && f.diff != null) return explica('ufc.factor.alcance', { ...comun, largo: txt(f.diff > 0 ? A.name : B.name), cm: dec(Math.abs(f.diff), 0) });
    if (f.key === 'experiencia') return explica('ufc.factor.experiencia', { ...comun, peleasA: int(A.fightsInDb), peleasB: int(B.fightsInDb) });
    return explica('ufc.factor.otro', { ...comun, factor: txt(f.label) });
  };
  const bullets = fuertes.slice(0, 3).map(frase);
  if (pMercadoA != null) bullets.push(explica('ufc.mercado', { pMercado: porc(pMercadoA), luchador: txt(A.name), pModelo: porc(p) }));
  if (A.weightClass && B.weightClass && A.weightClass !== B.weightClass) bullets.push(explica('ufc.categorias', { categoriaA: txt(A.weightClass), categoriaB: txt(B.weightClass) }));
  const fav = p >= 0.5 ? A : B;
  const otro = p >= 0.5 ? B : A;
  return resumen(explica('ufc.titular', { fav: txt(fav.name), rival: txt(otro.name), p: porc(Math.max(p, 1 - p)) }), bullets);
}
