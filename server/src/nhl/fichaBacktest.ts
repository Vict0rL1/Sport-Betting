// La evaluación del backtest de la NHL (la prueba con la que se publicó), tal como la enseña Diagnóstico.
// Recorre todo el archivo: se pide con evaluation/backtestAparte.ts, que la calcula en otro hilo.
import { getDb } from '../db.ts';
import { evaluarNhl } from './evaluacion.ts';
import { NHL } from './model.ts';

export function fichaBacktestNhl() {
  const { u } = getDb().prepare('SELECT MAX(game_date) AS u FROM nhl_games').get() as { u: string | null };
  const r = evaluarNhl();
  const m = r.modelo;
  return {
    partidos: r.partidos,
    puntuados: r.puntuados,
    holdoutExcluido: r.holdoutExcluido,
    ultimo: u,
    modelo: m ? { n: m.n, logLoss: m.logLoss, brier: m.brier, accuracy: m.accuracy, ece: m.ece } : null,
    referencias: r.referencias,
    porTemporada: r.porTemporada,
    aviso: r.aviso,
    nota: r.nota,
    parametros: { k: NHL.k, campo: NHL.campo, golesLiga: NHL.golesLiga, fuerzaProrroga: NHL.fuerzaProrroga },
  };
}
