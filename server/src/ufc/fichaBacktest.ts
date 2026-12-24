// La evaluación del modelo publicado de la UFC, tal como la enseña Diagnóstico. Recorre todo el archivo:
// se pide con evaluation/backtestAparte.ts, que la calcula en otro hilo.
import { getDb } from '../db.ts';
import { CANDIDATOS, MODELO_PUBLICADO, evaluacionPublicada } from './combinado.ts';
import { leerFichas, leerPeleas, REFERENCIAS, VALIDACION } from './evaluacion.ts';
import { estadoUfc, HOLDOUT_UFC } from './repo.ts';

export function fichaBacktestUfc() {
  const { u } = getDb().prepare('SELECT MAX(fecha) AS u FROM ufc_fights').get() as { u: string | null };
  const peleas = leerPeleas();
  const r = evaluacionPublicada(peleas, leerFichas());
  const m = r.modelo;
  const clavePorNombre = (nombre: string) => REFERENCIAS.find((x) => x.nombre === nombre)?.clave ?? 'otra';
  const tramo = (t: NonNullable<typeof r.prueba>['todo']) => ({
    n: t.n,
    modelo: t.modelo,
    referencias: t.referencias.map((x) => ({ clave: clavePorNombre(x.nombre), nombre: x.nombre, logLoss: x.ll, mean: x.mean, lo: x.lo, hi: x.hi, p: x.p })),
    contraElo: t.contraElo,
  });
  const e = peleas.length ? estadoUfc() : null;
  return {
    peleas: r.peleas,
    puntuadas: r.puntuadas,
    holdoutExcluido: r.holdoutExcluido,
    sinAtribuir: r.sinAtribuir,
    sinGanador: r.sinGanador,
    ultimo: u,
    modelo: m ? { n: m.n, logLoss: m.logLoss, brier: m.brier, accuracy: m.accuracy, ece: m.ece } : null,
    eloSolo: r.eloSolo,
    referencias: r.referencias,
    porAnio: r.porAnio,
    prueba: r.prueba
      ? {
          validacion: VALIDACION,
          eleccion: r.prueba.eleccion.map((x) => ({ candidato: x.candidato, rasgos: [...CANDIDATOS[x.candidato]], llEntrenamiento: x.llEntrenamiento })),
          elegido: r.prueba.elegido,
          todo: tramo(r.prueba.todo),
          enValidacion: tramo(r.prueba.validacion),
          pasa: r.prueba.pasa,
          mejoraAlElo: r.prueba.mejoraAlElo,
        }
      : null,
    pesos: e ? Object.fromEntries(CANDIDATOS[MODELO_PUBLICADO].map((k, i) => [k, e.pesos[i] ?? 0])) : {},
    ajustadaCon: e?.ajustadaCon ?? 0,
    holdoutDesde: HOLDOUT_UFC,
    aviso: r.aviso,
    nota:
      peleas.length === 0
        ? 'sin peleas en ufc_fights: corre npm run update-data:ufc donde la red alcance raw.githubusercontent.com.'
        : 'Walk-forward por año: cada año se predice con una logística ajustada solo con los anteriores. El holdout no se puntúa.',
  };
}
