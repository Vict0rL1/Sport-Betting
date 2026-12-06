// El resumen de la tarjeta del fútbol: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, exacto, explica, frases, int, porc, resumen, txt, type ExplicacionConTexto, type ParamExp, type Resumen } from '../explicaciones/index.ts';
import { describeAvailability, type SquadAvailability } from './players.ts';
import type { FbHeadToHead, FbMarketComparison, FbReliability, FbSide } from './predict.ts';

export interface DatosResumenFutbol {
  home: FbSide;
  away: FbSide;
  neutral: boolean;
  /** La ventaja de jugar en casa, en puntos de Elo (la del modelo). */
  ventajaCampo: number;
  probs: { home: number; draw: number; away: number };
  /** Partido abierto: el titular da la doble oportunidad. */
  open: boolean;
  outcomeProb: number;
  /** El veredicto y la doble oportunidad ya escritos (también van en `verdict`). */
  veredicto: ExplicacionConTexto;
  doble: ExplicacionConTexto;
  pDoble: number;
  scorelines: { label: string; probability: number }[];
  totalGoles: number;
  over25: number;
  bts: number;
  squadsKnown: boolean;
  homeSquad: SquadAvailability | null;
  awaySquad: SquadAvailability | null;
  h2h: FbHeadToHead;
  marketComparison: FbMarketComparison;
  reliability: Pick<FbReliability, 'level' | 'marginPp' | 'explicaciones'>;
}

export function resumenFutbol(d: DatosResumenFutbol): Resumen {
  const { home, away, neutral, probs, scorelines, h2h, marketComparison, reliability } = d;
  const top = scorelines[0];
  // Never lowercase the label: it contains a club name, and "gana manchester
  // city fc" reads like a bug even though the number is right.
  const una = (e: ExplicacionConTexto): ParamExp => frases([e], 'coma');
  const headline = d.open
    ? explica('futbol.titular.abierto', { doble: una(d.doble), pDoble: porc(d.pDoble), opcion: una(d.veredicto), pOpcion: porc(d.outcomeProb) })
    : explica('futbol.titular', { opcion: una(d.veredicto), pOpcion: porc(d.outcomeProb), marcador: txt(top.label), pMarcador: porc(top.probability) });

  const local = txt(home.name);
  const visitante = txt(away.name);
  const bullets: ExplicacionConTexto[] = [];
  bullets.push(explica('futbol.1x2', { local, pLocal: porc(probs.home), pEmpate: porc(probs.draw), visitante, pVisitante: porc(probs.away) }));
  bullets.push(
    explica('futbol.goles', { local, gLocal: exacto(home.expectedGoals), gVisitante: exacto(away.expectedGoals), visitante, total: exacto(d.totalGoles) }),
  );
  bullets.push(explica('futbol.overUnder', { pMas: porc(d.over25), pMenos: porc(1 - d.over25), pAmbos: porc(d.bts) }));
  bullets.push(
    explica('futbol.marcadores', {
      lista: frases(scorelines.slice(0, 3).map((x) => explica('futbol.marcador', { marcador: txt(x.label), p: porc(x.probability) })), 'coma'),
    }),
  );
  const homeAbsences = d.homeSquad ? describeAvailability(d.homeSquad, home.name) : null;
  const awayAbsences = d.awaySquad ? describeAvailability(d.awaySquad, away.name) : null;
  if (homeAbsences) bullets.push(homeAbsences);
  if (awayAbsences) bullets.push(awayAbsences);
  if (d.squadsKnown && !homeAbsences && !awayAbsences) bullets.push(explica('futbol.sinBajas'));
  bullets.push(neutral ? explica('futbol.campo.neutral') : explica('futbol.campo.casa', { equipo: local, puntos: exacto(d.ventajaCampo) }));
  bullets.push(
    explica('futbol.elo', { local, eloLocal: int(home.elo), rankLocal: int(home.eloRank), visitante, eloVisitante: int(away.elo), rankVisitante: int(away.eloRank) }),
  );
  bullets.push(
    explica('futbol.balance', {
      local,
      g: int(home.record.wins),
      e: int(home.record.draws),
      p: int(home.record.losses),
      gCasa: int(home.venueRecord.wins),
      eCasa: int(home.venueRecord.draws),
      pCasa: int(home.venueRecord.losses),
      visitante,
      g2: int(away.record.wins),
      e2: int(away.record.draws),
      p2: int(away.record.losses),
      gFuera: int(away.venueRecord.wins),
      eFuera: int(away.venueRecord.draws),
      pFuera: int(away.venueRecord.losses),
    }),
  );
  if (home.last5.length && away.last5.length) {
    bullets.push(explica('futbol.forma', { local, formaLocal: txt(home.last5.join('')), visitante, formaVisitante: txt(away.last5.join('')) }));
  }
  if (h2h.total > 0) {
    const rs = h2h.recentSeasons;
    const historico = { hg: int(h2h.homeWins), he: int(h2h.draws), hp: int(h2h.awayWins), total: int(h2h.total) };
    bullets.push(
      rs
        ? explica('futbol.h2h.reciente', { temporadas: int(rs.seasons), local, g: int(rs.homeWins), e: int(rs.draws), p: int(rs.awayWins), visitante, ...historico })
        : explica('futbol.h2h', { local, visitante, ...historico }),
    );
  }
  if (marketComparison.market) {
    const m = marketComparison.market;
    const e = marketComparison.edge!;
    if (marketComparison.verdict === 'agree') {
      bullets.push(explica('futbol.mercado.coincide', { pLocal: porc(m.home), pEmpate: porc(m.draw), pVisitante: porc(m.away) }));
    } else {
      const quien =
        marketComparison.verdict === 'value_home'
          ? local
          : marketComparison.verdict === 'value_away'
            ? visitante
            : una(explica('futbol.elEmpate'));
      const diff =
        marketComparison.verdict === 'value_home' ? e.home : marketComparison.verdict === 'value_away' ? e.away : e.draw;
      bullets.push(explica('futbol.mercado.value', { pp: dec(diff * 100, 1), quien }));
    }
  } else {
    bullets.push(explica('futbol.mercado.sin'));
  }
  if (reliability.level !== 'high') {
    const margen = dec(reliability.marginPp, 1);
    const primero = reliability.explicaciones[0];
    bullets.push(
      primero
        ? explica(`futbol.aviso.${reliability.level}.motivo`, { margen, motivo: { t: 'frases', v: [primero], sep: 'coma' } })
        : explica(`futbol.aviso.${reliability.level}`, { margen }),
    );
  }
  return resumen(headline, bullets);
}
