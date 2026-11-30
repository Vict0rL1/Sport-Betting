// El resumen de la tarjeta del béisbol: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, exacto, exactoSigno, explica, fecha, frases, int, porc, resumen, txt, type ExplicacionConTexto, type ParamExp, type Resumen } from '../explicaciones/index.ts';
import type { ParkFactor } from './parkFactors.ts';
import type { BsbMarketComparison, BsbReliability, BsbSide, BsbStarter } from './predict.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** El abridor en una frase: mejor, peor o como la media, o sin datos. */
export function describeStarter(rating: number | null, starts: number): ExplicacionConTexto {
  if (rating == null || starts === 0) return explica('beisbol.abridor.sinDatos');
  const pctBetter = Math.round((1 - rating) * 100);
  if (Math.abs(pctBetter) < 4) return explica('beisbol.abridor.media', { n: int(starts) });
  return pctBetter > 0
    ? explica('beisbol.abridor.mejor', { pct: int(pctBetter), n: int(starts) })
    : explica('beisbol.abridor.peor', { pct: int(-pctBetter), n: int(starts) });
}

export interface DatosResumenBeisbol {
  home: BsbSide;
  away: BsbSide;
  /** Muy igualado (por debajo del 55 %): el titular lo dice en vez de elegir. */
  close: boolean;
  outcome: 'home' | 'away';
  outcomeProb: number;
  /** El veredicto ya escrito (también va en `verdict`). */
  veredicto: ExplicacionConTexto;
  top: { label: string; probability: number };
  /** Inviernos sin partidos desde el último del archivo, y ese último día (AAAAMMDD). */
  inviernos: number;
  ultimo: string | null;
  win: { home: number; away: number };
  expectedTotal: number;
  totalLine: number;
  over: number;
  homeCoversRunLine: number;
  park: ParkFactor | null;
  pExtras: number;
  h2h: { n: number; hw: number; aw: number };
  marketComparison: BsbMarketComparison;
  reliability: Pick<BsbReliability, 'level' | 'marginPp' | 'explicaciones'>;
}

export function resumenBeisbol(d: DatosResumenBeisbol): Resumen {
  const { home, away, outcome, outcomeProb, top, marketComparison, reliability } = d;
  const headline = d.close
    ? explica('beisbol.titular.igualado', { equipo: txt(outcome === 'home' ? home.name : away.name), p: porc(outcomeProb) })
    : explica('beisbol.titular', { opcion: frases([d.veredicto], 'coma'), p: porc(outcomeProb), marcador: txt(top.label), pMarcador: porc(top.probability) });

  const local = txt(home.name);
  const visitante = txt(away.name);
  const bullets: ExplicacionConTexto[] = [];
  if (d.inviernos > 0) {
    bullets.push(
      d.inviernos === 1
        ? explica('beisbol.invierno.uno', { fecha: fecha(d.ultimo!) })
        : explica('beisbol.invierno.varios', { fecha: fecha(d.ultimo!), n: int(d.inviernos) }),
    );
  }
  bullets.push(explica('beisbol.ganador', { local, pLocal: porc(d.win.home), visitante, pVisitante: porc(d.win.away) }));
  const abridor = (x: BsbStarter): ParamExp => (x.name ? txt(x.name) : frases([explica('beisbol.sinAnunciar')], 'coma'));
  const detalle = (x: BsbStarter): ParamExp => frases([describeStarter(x.rating, x.starts)], 'coma');
  bullets.push(
    explica('beisbol.abridores', {
      local,
      abridorLocal: abridor(home.starter),
      detalleLocal: detalle(home.starter),
      visitante,
      abridorVisitante: abridor(away.starter),
      detalleVisitante: detalle(away.starter),
    }),
  );
  bullets.push(
    explica('beisbol.carreras', { local, cLocal: exacto(home.expectedRuns), cVisitante: exacto(away.expectedRuns), visitante, total: exacto(d.expectedTotal) }),
  );
  bullets.push(
    explica('beisbol.total', { linea: exacto(d.totalLine), pMas: porc(d.over), pMenos: porc(1 - d.over), local, hcp: exactoSigno(-1.5), pLinea: porc(d.homeCoversRunLine) }),
  );
  const park = d.park;
  if (park && Math.abs(park.factor - 1) >= 0.02) {
    const pct = Math.round((park.factor - 1) * 100);
    const runs = round2(d.expectedTotal - d.expectedTotal / park.factor);
    bullets.push(
      explica(pct > 0 ? 'beisbol.estadio.sube' : 'beisbol.estadio.baja', { estadio: txt(park.name), pct: int(Math.abs(pct)), carreras: exactoSigno(runs), n: int(park.games) }),
    );
  }
  bullets.push(explica('beisbol.extras', { p: porc(d.pExtras) }));
  bullets.push(
    explica('beisbol.elo', { local, eloLocal: int(home.elo), rankLocal: int(home.eloRank), visitante, eloVisitante: int(away.elo), rankVisitante: int(away.eloRank) }),
  );
  bullets.push(
    explica('beisbol.balance', {
      local,
      g: int(home.record.wins),
      p: int(home.record.losses),
      gCasa: int(home.venueRecord.wins),
      pCasa: int(home.venueRecord.losses),
      visitante,
      g2: int(away.record.wins),
      p2: int(away.record.losses),
      gFuera: int(away.venueRecord.wins),
      pFuera: int(away.venueRecord.losses),
    }),
  );
  if (home.pythagorean != null && away.pythagorean != null) {
    bullets.push(explica('beisbol.pitagorico', { local, pLocal: porc(home.pythagorean), visitante, pVisitante: porc(away.pythagorean) }));
  }
  if (home.last10.length && away.last10.length) {
    bullets.push(explica('beisbol.ultimos10', { local, fLocal: txt(home.last10.join('')), visitante, fVisitante: txt(away.last10.join('')) }));
  }
  if (d.h2h.n > 0) {
    bullets.push(explica('beisbol.h2h', { local, g: int(d.h2h.hw), p: int(d.h2h.aw), visitante, n: int(d.h2h.n) }));
  }
  if (marketComparison.market) {
    const m = marketComparison.market;
    if (marketComparison.verdict === 'agree') {
      bullets.push(explica('beisbol.mercado.coincide', { pLocal: porc(m.home), pVisitante: porc(m.away) }));
    } else {
      const which = marketComparison.verdict === 'value_home' ? local : visitante;
      const diff = marketComparison.verdict === 'value_home' ? marketComparison.edge!.home : marketComparison.edge!.away;
      bullets.push(explica('beisbol.mercado.value', { pp: dec(diff * 100, 1), quien: which }));
    }
  } else {
    bullets.push(explica('beisbol.mercado.sin'));
  }
  if (reliability.level !== 'high') {
    const margen = dec(reliability.marginPp, 1);
    const primero = reliability.explicaciones[0];
    bullets.push(
      primero
        ? explica(`beisbol.aviso.${reliability.level}.motivo`, { margen, motivo: { t: 'frases', v: [primero], sep: 'coma' } })
        : explica(`beisbol.aviso.${reliability.level}`, { margen }),
    );
  }
  return resumen(headline, bullets);
}
