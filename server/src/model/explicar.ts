// El resumen de la tarjeta del tenis: qué frases se cuentan y con qué cifras.
//
// Fuera de la huella del modelo (`MODEL_FILES` en versions.ts) a propósito: cambiar qué se cuenta o
// cómo no cambia ningún número, y no debe abrir una versión nueva del modelo. Todo lo que llega aquí
// ya está calculado en predict.ts; este fichero no decide nada.

import { dec, exacto, explica, frases, int, porc, resumen, txt, type ExplicacionConTexto } from '../explicaciones/index.ts';
import type { FormSignal } from './form.ts';
import type { H2HSignal } from './h2h.ts';
import type { MarketComparison, ValueVerdict } from './market.ts';
import type { ScorelineDistribution } from './scoreline.ts';
import type { Reliability } from './reliability.ts';
import type { FitnessSignals, ServeStats, SurfaceRecord, TournamentHistory } from '../types.ts';
import type { ConfidenceTier, EffectiveRating, MatchSummary } from './predict.ts';

/**
 * Qué dice el mercado del favorito, leído del veredicto de `compareToMarket` (el mismo que decide la
 * ventaja): coincide, el modelo le da más (optimista) o menos (pesimista). Lo usan el tenis y el
 * baloncesto.
 */
export function sentidoMercado(verdict: ValueVerdict, favEsP1: boolean): 'coincide' | 'optimista' | 'pesimista' {
  if (verdict === 'agree' || verdict === 'no_market') return 'coincide';
  return (verdict === 'value_p1') === favEsP1 ? 'optimista' : 'pesimista';
}

/**
 * Write the "what's most likely to happen" summary in plain Spanish. Everything
 * here restates numbers already computed above — no new modelling — so the text
 * can never disagree with the figures shown next to it. Uncertainty is stated
 * explicitly (a coin-flip is described as such, not dressed up as a pick).
 */
export function buildSummary(args: {
  p1: string;
  p2: string;
  prob1: number;
  confidence: ConfidenceTier;
  surface: string;
  eff1: EffectiveRating;
  eff2: EffectiveRating;
  form1: FormSignal;
  form2: FormSignal;
  h2h: H2HSignal;
  serve1: ServeStats;
  serve2: ServeStats;
  rec1: SurfaceRecord;
  rec2: SurfaceRecord;
  market: MarketComparison;
  scorelines: ScorelineDistribution;
  fitness: { p1: FitnessSignals; p2: FitnessSignals };
  tournamentHistory: { p1: TournamentHistory; p2: TournamentHistory } | null;
  reliability: Reliability;
}): MatchSummary {
  const { p1, p2, prob1, confidence, h2h, market } = args;
  const favIsP1 = prob1 >= 0.5;
  const fav = favIsP1 ? p1 : p2;
  const dog = favIsP1 ? p2 : p1;
  // One decimal everywhere, matching what the UI displays, so the prose and the
  // big numbers never show different figures for the same quantity.
  const favProb = porc(Math.max(prob1, 1 - prob1));
  const dogProb = porc(Math.min(prob1, 1 - prob1));
  // La superficie, como pieza de la frase en cada idioma; una desconocida, tal cual la trae el dato.
  const clave = args.surface.toLowerCase();
  const superficie =
    clave === 'hard' || clave === 'clay' || clave === 'grass' ? frases([explica(`tenis.superficie.${clave}`)], 'coma') : txt(clave);

  // --- Headline ---
  // Most likely single outcome, with its own probability — derived, not guessed.
  const top = args.scorelines.outcomes[0];
  const headline =
    confidence === 'toss_up'
      ? explica('tenis.titular.parejo', { fav: txt(fav), pFav: favProb, pDog: dogProb })
      : explica('tenis.titular', { fav: txt(fav), pFav: favProb, marcador: txt(top.label), lado: txt(top.side === 1 ? p1 : p2), pMarcador: porc(top.probability) });

  const bullets: ExplicacionConTexto[] = [];

  // --- Surface / rating ---
  const favEff = favIsP1 ? args.eff1 : args.eff2;
  const dogEff = favIsP1 ? args.eff2 : args.eff1;
  if (favEff.surface != null && dogEff.surface != null) {
    // Judge "who is better" on the very numbers shown, so the words can't
    // contradict the figures (a 2-point gap is not an advantage).
    const favS = Math.round(favEff.surface);
    const dogS = Math.round(dogEff.surface);
    const leader = favS >= dogS ? fav : dog;
    bullets.push(
      Math.abs(favS - dogS) >= 25
        ? explica('tenis.elo.mejor', { superficie, lider: txt(leader), alto: int(Math.max(favS, dogS)), bajo: int(Math.min(favS, dogS)) })
        : explica('tenis.elo.parejo', { superficie, fav: int(favS), dog: int(dogS) }),
    );
  } else {
    bullets.push(explica('tenis.elo.general', { fav: int(favEff.overall), dog: int(dogEff.overall) }));
  }

  // --- Surface record ---
  const favRec = favIsP1 ? args.rec1 : args.rec2;
  const dogRec = favIsP1 ? args.rec2 : args.rec1;
  if (favRec.wins + favRec.losses >= 5 && dogRec.wins + dogRec.losses >= 5) {
    bullets.push(
      explica('tenis.historialSuperficie', { superficie, fav: txt(fav), favG: int(favRec.wins), favP: int(favRec.losses), dog: txt(dog), dogG: int(dogRec.wins), dogP: int(dogRec.losses) }),
    );
  }

  // --- Form ---
  const favForm = favIsP1 ? args.form1 : args.form2;
  const dogForm = favIsP1 ? args.form2 : args.form1;
  const racha = (f: FormSignal, who: string): ExplicacionConTexto | null =>
    f.streak >= 2
      ? explica('tenis.forma.rachaGana', { quien: txt(who), n: int(f.streak) })
      : f.streak <= -2
        ? explica('tenis.forma.rachaPierde', { quien: txt(who), n: int(-f.streak) })
        : null;
  const rachas = [racha(favForm, fav), racha(dogForm, dog)].filter((x): x is ExplicacionConTexto => x != null);
  if (rachas.length) {
    bullets.push(explica('tenis.forma.rachas', { partes: frases(rachas, 'pyc') }));
  } else {
    bullets.push(explica('tenis.forma.parecida', { pFav: porc(favForm.winRate, 0), pDog: porc(dogForm.winRate, 0) }));
  }

  // --- Head-to-head ---
  if (h2h.total === 0) {
    bullets.push(explica('tenis.h2h.nunca'));
  } else {
    const favWins = favIsP1 ? h2h.p1Wins : h2h.p2Wins;
    const dogWins = favIsP1 ? h2h.p2Wins : h2h.p1Wins;
    const leader = favWins > dogWins ? fav : dog;
    const hi = Math.max(favWins, dogWins);
    const lo = Math.min(favWins, dogWins);
    if (favWins === dogWins) {
      bullets.push(explica('tenis.h2h.igualado', { a: int(hi), b: int(lo), total: int(h2h.total) }));
    } else if (h2h.total <= 2) {
      // One or two meetings is anecdote, not dominance — say it plainly.
      bullets.push(explica('tenis.h2h.pocos', { n: int(h2h.total), lider: txt(leader) }));
    } else {
      bullets.push(
        hi - lo >= 2
          ? explica('tenis.h2h.domina', { lider: txt(leader), a: int(hi), b: int(lo) })
          : explica('tenis.h2h.ajustado', { a: int(hi), b: int(lo), lider: txt(leader) }),
      );
    }
  }

  // --- Serve edge ---
  const favServe = favIsP1 ? args.serve1 : args.serve2;
  const dogServe = favIsP1 ? args.serve2 : args.serve1;
  if (favServe.acePct != null && dogServe.acePct != null) {
    const diff = favServe.acePct - dogServe.acePct;
    if (Math.abs(diff) >= 3) {
      const better = diff > 0 ? fav : dog;
      bullets.push(
        explica('tenis.saque', { mejor: txt(better), alto: exacto(Math.max(favServe.acePct, dogServe.acePct)), bajo: exacto(Math.min(favServe.acePct, dogServe.acePct)) }),
      );
    }
  }

  // --- Scoreline shape: how the match is likely to unfold ---
  bullets.push(
    explica('tenis.sets', { pDecisivo: porc(args.scorelines.decidingSetProbability), pCorridos: porc(args.scorelines.straightSetsProbability) }),
  );

  // --- Tournament history ---
  if (args.tournamentHistory) {
    const th = favIsP1 ? args.tournamentHistory.p1 : args.tournamentHistory.p2;
    const to = favIsP1 ? args.tournamentHistory.p2 : args.tournamentHistory.p1;
    if (th.played > 0 || to.played > 0) {
      const describe = (who: string, h: TournamentHistory): ExplicacionConTexto =>
        h.played === 0
          ? explica('tenis.torneo.nunca', { quien: txt(who) })
          : h.titles > 0
            ? explica('tenis.torneo.titulos', { quien: txt(who), g: int(h.wins), p: int(h.losses), t: int(h.titles) })
            : h.bestRound
              ? explica('tenis.torneo.ronda', { quien: txt(who), g: int(h.wins), p: int(h.losses), ronda: txt(h.bestRound) })
              : explica('tenis.torneo.balance', { quien: txt(who), g: int(h.wins), p: int(h.losses) });
      bullets.push(explica('tenis.torneo', { partes: frases([describe(fav, th), describe(dog, to)], 'pyc') }));
    }
  }

  // --- Physical availability (evidence from results, not a medical claim) ---
  const fitnessNotes: ExplicacionConTexto[] = [];
  for (const [who, f] of [
    [fav, favIsP1 ? args.fitness.p1 : args.fitness.p2],
    [dog, favIsP1 ? args.fitness.p2 : args.fitness.p1],
  ] as [string, FitnessSignals][]) {
    const flags: ExplicacionConTexto[] = [];
    if (f.retirements > 0) flags.push(explica('tenis.fisico.retiros', { n: int(f.retirements) }));
    if (f.walkovers > 0) flags.push(explica('tenis.fisico.wo', { n: int(f.walkovers) }));
    if (f.daysSinceLastMatch != null && f.daysSinceLastMatch > 45) flags.push(explica('tenis.fisico.inactivo', { n: int(f.daysSinceLastMatch) }));
    if (f.matchesLast30Days >= 12) flags.push(explica('tenis.fisico.carga', { n: int(f.matchesLast30Days) }));
    if (flags.length) fitnessNotes.push(explica('tenis.fisico.jugador', { quien: txt(who), senales: frases(flags, 'coma') }));
  }
  if (fitnessNotes.length) {
    bullets.push(explica('tenis.fisico', { partes: frases(fitnessNotes, 'pyc') }));
  }

  // --- Market agreement ---
  if (market.market) {
    const marketFav = favIsP1 ? market.market.implied1 : market.market.implied2;
    const pMercado = porc(marketFav);
    // Del veredicto y no de otra resta: justo en el umbral, la resta en puntos y el veredicto podían
    // decir cosas distintas (revisión de quant-reviewer de la propuesta 4).
    const sentido = sentidoMercado(market.verdict, favIsP1);
    if (sentido === 'coincide') {
      bullets.push(explica('tenis.mercado.coincide', { pMercado, fav: txt(fav) }));
    } else if (sentido === 'optimista') {
      bullets.push(explica('tenis.mercado.optimista', { fav: txt(fav), pModelo: favProb, pMercado }));
    } else {
      bullets.push(explica('tenis.mercado.pesimista', { fav: txt(fav), pMercado, pModelo: favProb, dog: txt(dog) }));
    }
  } else {
    bullets.push(explica('tenis.mercado.sin'));
  }

  // --- How solid is this prediction? (closing caveat, last on purpose) ---
  // Stated as a range rather than a single number when the evidence is thin, so
  // the confidence of the wording matches the confidence of the data.
  const rel = args.reliability;
  if (rel.level !== 'high') {
    const banda = { p: favProb, margen: dec(rel.marginPp, 1) };
    const primero = rel.explicaciones[0];
    bullets.push(
      primero
        ? explica(`tenis.aviso.${rel.level}.motivo`, { ...banda, motivo: { t: 'frases', v: [primero], sep: 'coma' } })
        : explica(`tenis.aviso.${rel.level}`, banda),
    );
  }

  return resumen(headline, bullets);
}
