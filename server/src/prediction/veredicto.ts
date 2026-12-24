// La frase de la tarjeta («Lo más probable: gana…») sale del MISMO número que las barras.
//
// EL FALLO (24-dic): la cabecera enseña lo publicado (y en la NFL, además, mezclado con el mercado), pero la
// frase salía del cálculo crudo de ahora. Con favoritos distintos, la ficha decía «Gana Houston» encima de
// Filadelfia 55 % – Houston 45 %. Aquí se rehace desde la cabecera con las mismas reglas de cada deporte.
// Vive fuera de los ficheros del modelo: cambiar una frase no es cambiar de modelo (versions.ts).
import { explica, porc, sinTexto, txt, type Resumen } from '../explicaciones/index.ts';
import { scorelineDistribution } from '../model/scoreline.ts';
import type { SportId } from '../sports.ts';

type Lados = { home: number; away: number };
interface Forma {
  teams: { home: { name: string }; away: { name: string } };
  fighters: { home: { name: string }; away: { name: string } };
  players: { p1: { name: string }; p2: { name: string } };
  final: Lados & { draw: number };
  model: Lados & { probHome: number; probAway: number; prob1: number; prob2: number };
  verdict: Record<string, unknown>;
  reliability: { marginPp: number };
  scorelines: { bestOf: number };
  summary?: Resumen;
}

/** Los tramos de confianza de baloncesto y tenis (basketball/predict.ts y model/predict.ts). */
export function tramoDeConfianza(p: number): 'toss_up' | 'slight' | 'clear' | 'strong' {
  const d = Math.abs(p - 0.5);
  return d < 0.05 ? 'toss_up' : d < 0.12 ? 'slight' : d < 0.25 ? 'clear' : 'strong';
}
const decima = (x: number) => Math.round(x * 10) / 10;

export function alinearVeredicto<P extends object>(sport: SportId, prediction: P): P {
  const p = prediction as unknown as Forma;
  if (!p.verdict) return prediction;
  const poner = (x: Record<string, unknown>) => {
    p.verdict = { ...p.verdict, ...x };
  };
  if (sport === 'nfl') {
    const { home, away } = p.final;
    const v = explica('nfl.veredicto', { equipo: txt(home >= away ? p.teams.home.name : p.teams.away.name) });
    const marginPp = Math.abs(home - away) * 100;
    poner({ label: v.texto, explicacion: sinTexto(v), close: marginPp < 10, marginPp: decima(marginPp) });
  } else if (sport === 'nhl' || sport === 'ufc') {
    const { home } = p.final;
    const lados = sport === 'ufc' ? p.fighters : p.teams;
    poner({ label: home >= 0.5 ? lados.home.name : lados.away.name, close: Math.abs(home - 0.5) * 100 < p.reliability.marginPp });
  } else if (sport === 'baseball') {
    const outcome = p.model.home >= p.model.away ? 'home' : 'away';
    const probability = p.model[outcome];
    const v = explica('beisbol.veredicto', { equipo: txt(p.teams[outcome].name) });
    poner({ outcome, label: v.texto, explicacion: sinTexto(v), probability, close: probability < 0.55 });
  } else if (sport === 'basketball') {
    const h = p.model.probHome;
    const favored = h === 0.5 ? null : h > 0.5 ? 'home' : 'away';
    poner({ favored, favoredName: favored ? p.teams[favored].name : null, confidence: tramoDeConfianza(h), marginPct: decima(Math.abs(h - 0.5) * 100) });
  } else if (sport === 'tennis') {
    const a = p.model.prob1;
    const favoredSide = a === 0.5 ? null : a > 0.5 ? 1 : 2;
    poner({ favoredSide, favoredName: favoredSide ? p.players[favoredSide === 1 ? 'p1' : 'p2'].name : null, confidence: tramoDeConfianza(a), marginPct: decima(Math.abs(a - 0.5) * 100) });
    // El titular («Lo más probable: gana…»), con el marcador más probable de ESA probabilidad.
    if (p.summary?.explicaciones && a !== 0.5) {
      const [fav, pFav] = a > 0.5 ? [p.players.p1.name, a] : [p.players.p2.name, 1 - a];
      const top = scorelineDistribution(a, p.scorelines.bestOf).outcomes[0];
      const h = tramoDeConfianza(a) === 'toss_up'
        ? explica('tenis.titular.parejo', { fav: txt(fav), pFav: porc(pFav), pDog: porc(1 - pFav) })
        : explica('tenis.titular', { fav: txt(fav), pFav: porc(pFav), marcador: txt(top.label), lado: txt(p.players[top.side === 1 ? 'p1' : 'p2'].name), pMarcador: porc(top.probability) });
      p.summary = { ...p.summary, headline: h.texto, explicaciones: { ...p.summary.explicaciones, headline: sinTexto(h) } };
    }
  } else if (sport === 'football') {
    const { home, draw, away } = p.final;
    const outcome = home >= draw && home >= away ? 'home' : draw >= away ? 'draw' : 'away';
    const equipo = outcome === 'draw' ? null : txt(p.teams[outcome].name);
    const v = equipo ? explica('futbol.veredicto.gana', { equipo }) : explica('futbol.veredicto.empate');
    const enFrase = equipo ? explica('futbol.veredictoEnFrase.gana', { equipo }) : explica('futbol.veredictoEnFrase.empate');
    const probability = p.final[outcome];
    const local = home + draw >= draw + away;
    const doble = local ? explica('futbol.dobleOportunidad.1X', { equipo: txt(p.teams.home.name) }) : explica('futbol.dobleOportunidad.X2', { equipo: txt(p.teams.away.name) });
    poner({
      outcome, label: v.texto, explicacion: sinTexto(v), enFrase: sinTexto(enFrase), probability, open: probability < 0.4,
      doubleChance: { outcome: local ? '1X' : 'X2', label: doble.texto, probability: local ? home + draw : draw + away, explicacion: sinTexto(doble) },
    });
  }
  return prediction;
}
