// El candado de la carpeta de datos: un solo servidor (o una sola restauración) a la vez.
//
// ===========================================================================
// POR QUÉ (data-guardian, 4-dic)
// ===========================================================================
// Con la app siempre en marcha (npm run servicio), las defensas contra dos servidores sobre la misma
// base eran sondas HTTP a un puerto, con 800 ms de paciencia. No bastan:
//   · el servidor abre la base, migra y escribe ANTES de escuchar, así que un servidor que arranca, o
//     que launchd relanza cada 30 s, no contesta todavía y ya escribe;
//   · el servicio escucha en el 7373 y la API de `npm run dev` en el 7374: no compiten por el puerto;
//   · un servidor ocupado (la copia diaria con VACUUM INTO es síncrona) no contesta a tiempo.
// Dos servidores son dos ciclos de cuotas (doble gasto), avisos repetidos y dos pasadas del banco de
// papel, que lee el banco una vez e inserta filas inmutables: juntas pueden pasarse de los topes.
//
// ===========================================================================
// CÓMO
// ===========================================================================
// Un fichero SQLite aparte (data/.servidor.lock) con `locking_mode=EXCLUSIVE` y una transacción
// EXCLUSIVE que no se cierra mientras dure el proceso. Ninguna otra conexión, de este proceso o de otro,
// consigue la suya; y si el proceso muere, el sistema suelta el candado (cerrojos POSIX). El fichero se
// queda en 0 bytes: con el diario en memoria, no aparece ni un `-journal` a su lado. Lo toman el servidor
// (antes de abrir la base) y la restauración; NO los procesos hijo que el servidor lanza para bajar
// resultados, que trabajan bajo su candado.
//
// OJO (data-guardian, 4-dic): con cerrojos POSIX, si el proceso que tiene el candado abre y cierra ese
// mismo fichero por otra vía (fs.readFileSync, por ejemplo), el sistema le quita el candado sin avisar.
// Nada lo hace hoy; no lo leas desde el servidor.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const FICHERO_CANDADO = '.servidor.lock';

export interface Candado {
  fichero: string;
  soltar(): void;
}

function intentar(fichero: string): DatabaseSync | null {
  const db = new DatabaseSync(fichero);
  try {
    db.exec('PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = MEMORY;');
    db.exec('BEGIN EXCLUSIVE;');
    return db;
  } catch (e) {
    try {
      db.close();
    } catch {
      // ya cerrada
    }
    if (/locked|busy/i.test((e as Error).message)) return null;
    throw e;
  }
}

/** Espera síncrona sin gastar CPU: el arranque aún no tiene nada más que hacer. */
const dormir = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Toma el candado de `dir`, esperando hasta `esperaMs` a que otro lo suelte (`tsx watch` arranca el
 * nuevo proceso mientras el viejo aún se apaga). null si no se consigue. Quien lo tome tiene que
 * guardar la referencia: si se la lleva el recolector, la conexión se cierra y el candado se suelta.
 */
export function tomarCandado(dir: string, { esperaMs = 15_000, cadaMs = 250 }: { esperaMs?: number; cadaMs?: number } = {}): Candado | null {
  fs.mkdirSync(dir, { recursive: true });
  const fichero = path.join(dir, FICHERO_CANDADO);
  // Una espera que no es un número no espera: con NaN, Atomics.wait esperaría para siempre (data-guardian).
  const fin = Date.now() + (Number.isFinite(esperaMs) && esperaMs > 0 ? esperaMs : 0);
  for (;;) {
    const db = intentar(fichero);
    if (db) {
      return {
        fichero,
        soltar: () => {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // sin transacción abierta
          }
          try {
            db.close();
          } catch {
            // ya cerrada
          }
        },
      };
    }
    if (Date.now() >= fin) return null;
    dormir(Math.min(cadaMs, Math.max(1, fin - Date.now())));
  }
}
