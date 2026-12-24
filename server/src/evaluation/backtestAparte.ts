// Las evaluaciones que recorren todo el archivo, fuera del hilo del servidor.
//
// La de la NHL son unos 7 s y la de la UFC casi 3 (24-dic). El servidor tiene un solo hilo: calculadas
// ahí, dejaba de contestar a todo mientras tanto. Se calculan en un worker, una vez por cada cambio del
// archivo, y quien llegue mientras se calcula espera al mismo resultado.
import { Worker } from 'node:worker_threads';
import { getDb } from '../db.ts';
import { FICHAS, type DeporteConFicha } from './fichasBacktest.ts';

const memo = new Map<DeporteConFicha, { firma: string; ficha: Promise<unknown> }>();
const HILO = new URL('./backtestHilo.ts', import.meta.url);

function enOtroHilo(deporte: DeporteConFicha, hilo: URL): Promise<unknown> {
  return new Promise((bien, mal) => {
    // Solo el cargador de TypeScript: los demás --import del proceso son suyos, no del hilo.
    const w = new Worker(hilo, { workerData: { deporte }, execArgv: ['--import', import.meta.resolve('tsx')] });
    w.once('message', bien);
    w.once('error', mal);
    w.once('exit', () => mal(new Error('el hilo terminó sin dar la ficha')));
  });
}

export async function backtestAparte(deporte: DeporteConFicha, opts: { hilo?: URL; sinMemoria?: boolean } = {}): Promise<unknown> {
  const { tabla, calcular } = FICHAS[deporte];
  const f = getDb().prepare(`SELECT COUNT(*) AS n, MAX(ingested_at) AS i FROM ${tabla}`).get() as { n: number; i: string | null };
  const firma = `${f.n}|${f.i}`;
  const ya = memo.get(deporte);
  if (ya?.firma === firma && !opts.sinMemoria) return ya.ficha;
  // Si el hilo no puede (sin memoria, sin el cargador), aquí: más lento, pero con respuesta.
  const ficha = enOtroHilo(deporte, opts.hilo ?? HILO).catch(() => calcular());
  const entrada = { firma, ficha };
  memo.set(deporte, entrada);
  // Un fallo no se guarda: la próxima visita lo vuelve a intentar.
  ficha.catch(() => {
    if (memo.get(deporte) === entrada) memo.delete(deporte);
  });
  return ficha;
}
