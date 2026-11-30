// El resumen de la tarjeta del baloncesto: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, exactoSigno, explica, frases, int, porc, resumen, txt, type ExplicacionConTexto, type ParamExp, type Resumen } from '../explicaciones/index.ts';
import { LONG_LAYOFF_DAYS, SEASON_CARRYOVER } from './elo.ts';
import { VALUE_THRESHOLD, type MarketComparison } from '../model/market.ts';
import type { ConfidenceTier, HeadToHead, Reliability, TeamSide } from './predict.ts';

/** Un hueco de días dicho en días, meses o años. */
export function humanGap(days: number): ExplicacionConTexto {
  if (days < 60) return explica('tiempo.dias', { n: int(days) });
  const months = Math.round(days / 30);
  if (months < 24) return explica('tiempo.meses', { n: int(months) });
  return explica('tiempo.anios', { n: int(Math.round(days / 365)) });
}

function describeRest(side: TeamSide): ExplicacionConTexto | null {
  if (side.daysRest == null) return null;
  if (side.backToBack) return explica('baloncesto.descanso.b2b', { equipo: txt(side.name) });
  if (side.daysRest === 1) return null; // the normal case; not worth a bullet
  // Past a week the gap is no longer "rest" but a layoff of unknown cause — most
  // often that the results simply end there. Saying "llega con 4064 días de
  // descanso" would be technically true and completely misleading.
  if (side.daysRest >= LONG_LAYOFF_DAYS) {
    return explica('baloncesto.descanso.parado', { equipo: txt(side.name), tiempo: frases([humanGap(side.daysRest)], 'coma') });
  }
  return explica('baloncesto.descanso.dias', { equipo: txt(side.name), n: int(side.daysRest) });
}

export interface DatosResumenBaloncesto {
  home: TeamSide;
  away: TeamSide;
  neutral: boolean;
  confidence: ConfidenceTier;
  probHome: number;
  probAway: number;
  /** Margen esperado para el local, en puntos. */
  margin: number;
  homeAdvantage: number;
  pretemporada: boolean;
  projHome: number | null;
  projAway: number | null;
  /** La diferencia esperada ya escrita (también va en `projection`). */
  spread: ExplicacionConTexto;
  h2h: HeadToHead;
  marketComparison: MarketComparison;
  reliability: Pick<Reliability, 'level' | 'marginPp' | 'explicaciones'>;
}

export function resumenBaloncesto(d: DatosResumenBaloncesto): Resumen {
  const { home, away, neutral, probHome, probAway, margin, homeAdvantage, projHome, projAway, h2h, marketComparison, reliability } = d;
  const favoredIsHome = probHome >= 0.5;
  const favName = favoredIsHome ? home.name : away.name;
  const dogName = favoredIsHome ? away.name : home.name;

  // Everything below restates figures computed in predict.ts; no new modelling, so the
  // prose can never disagree with the numbers next to it.
  const favProb = porc(Math.max(probHome, probAway));
  const headline =
    d.confidence === 'toss_up'
      ? explica('baloncesto.titular.parejo', { fav: txt(favName), p: favProb })
      : Math.abs(margin) >= 0.5
        ? explica('baloncesto.titular.margen', { fav: txt(favName), p: favProb, puntos: dec(Math.abs(margin), 1) })
        : explica('baloncesto.titular.ajustado', { fav: txt(favName), p: favProb });

  const local = txt(home.name);
  const visitante = txt(away.name);
  const bullets: ExplicacionConTexto[] = [];

  bullets.push(
    neutral
      ? explica('baloncesto.cancha.neutral')
      : // Del número y no de una frase fija: la frase antigua decía «~60 %», que era
        // la NBA de hace veinte años y justo el error que la ventaja aprendida corrige.
        explica('baloncesto.cancha.casa', { equipo: local, puntos: int(homeAdvantage), p: porc(1 / (1 + Math.pow(10, -homeAdvantage / 400)), 0) }),
  );

  if (d.pretemporada) bullets.push(explica('baloncesto.pretemporada', { p: porc(SEASON_CARRYOVER, 0) }));

  bullets.push(
    explica('baloncesto.elo', { local, eloLocal: int(home.elo), rankLocal: int(home.eloRank), visitante, eloVisitante: int(away.elo), rankVisitante: int(away.eloRank) }),
  );

  if (projHome != null && projAway != null) {
    bullets.push(explica('baloncesto.marcador', { local, pLocal: int(projHome), pVisitante: int(projAway), visitante, total: int(projHome + projAway) }));
  }

  bullets.push(explica('baloncesto.diferencia', { dif: frases([d.spread], 'coma') }));

  // Records, split by venue because that's the relevant one for each side.
  bullets.push(
    explica('baloncesto.balance', {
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

  const formOf = (s: TeamSide): ExplicacionConTexto | null => {
    const last = s.last10.slice(0, 5);
    if (last.length === 0) return null;
    const w = last.filter((g) => g.won).length;
    return explica('baloncesto.forma.equipo', { equipo: txt(s.name), g: int(w), p: int(last.length - w), n: int(last.length) });
  };
  const f1 = formOf(home);
  const f2 = formOf(away);
  if (f1 && f2) bullets.push(explica('baloncesto.forma', { partes: frases([f1, f2], 'pyc') }));

  const restNotes = [describeRest(home), describeRest(away)].filter((x): x is ExplicacionConTexto => x != null);
  if (restNotes.length) bullets.push(explica('baloncesto.descanso', { partes: frases(restNotes, 'pyc') }));

  if (h2h.total > 0) {
    const rs = h2h.recentSeasons;
    const base = { local, visitante, hg: int(h2h.homeWins), hp: int(h2h.awayWins), total: int(h2h.total) };
    const margen: Record<string, ParamExp> = h2h.averageMargin != null ? { margen: exactoSigno(h2h.averageMargin) } : {};
    const conMargen = h2h.averageMargin != null;
    bullets.push(
      rs
        ? explica(conMargen ? 'baloncesto.h2h.reciente.margen' : 'baloncesto.h2h.reciente', { ...base, ...margen, temporadas: int(rs.seasons), g: int(rs.homeWins), p: int(rs.awayWins) })
        : explica(conMargen ? 'baloncesto.h2h.margen' : 'baloncesto.h2h', { ...base, ...margen }),
    );
  } else {
    bullets.push(explica('baloncesto.h2h.nunca'));
  }

  if (marketComparison.market) {
    const mFav = favoredIsHome
      ? marketComparison.market.implied1
      : marketComparison.market.implied2;
    const gapPp = (Math.max(probHome, probAway) - mFav) * 100;
    const pMercado = porc(mFav);
    if (Math.abs(gapPp) < VALUE_THRESHOLD * 100) {
      bullets.push(explica('baloncesto.mercado.coincide', { pMercado, fav: txt(favName) }));
    } else if (gapPp > 0) {
      bullets.push(explica('baloncesto.mercado.optimista', { fav: txt(favName), pModelo: favProb, pMercado }));
    } else {
      bullets.push(explica('baloncesto.mercado.pesimista', { fav: txt(favName), pMercado, pModelo: favProb, dog: txt(dogName) }));
    }
  } else {
    bullets.push(explica('baloncesto.mercado.sin'));
  }

  if (reliability.level !== 'high') {
    const banda = { p: favProb, margen: dec(reliability.marginPp, 1) };
    const primero = reliability.explicaciones[0];
    bullets.push(
      primero
        ? explica(`baloncesto.aviso.${reliability.level}.motivo`, { ...banda, motivo: { t: 'frases', v: [primero], sep: 'coma' } })
        : explica(`baloncesto.aviso.${reliability.level}`, banda),
    );
  }

  return resumen(headline, bullets);
}
