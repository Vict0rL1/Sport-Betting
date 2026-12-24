// El otro hilo de backtestAparte.ts: abre su propia conexión, calcula una ficha y la devuelve.
import { parentPort, workerData } from 'node:worker_threads';
import { cerrarDb } from '../db.ts';
import { FICHAS, type DeporteConFicha } from './fichasBacktest.ts';

const ficha = await FICHAS[(workerData as { deporte: DeporteConFicha }).deporte].calcular();
cerrarDb();
parentPort?.postMessage(ficha);
