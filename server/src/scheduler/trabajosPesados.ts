// Los trabajos programados que son minutos de cálculo o de disco, cada uno en su proceso (proceso.ts).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ultimaCopia } from '../db/backup.ts';
import { conRegistro } from '../ingest/runs.ts';
import { correrGuion } from './proceso.ts';

const GUIONES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts');

/** La copia del libro mayor, con `npm run backup`: el guion anota su fila en ingestion_runs. */
export async function copiaProgramada(log: (m: string) => void, horas: number): Promise<{ hecha: boolean }> {
  const ultima = ultimaCopia();
  if (ultima && Date.now() - Date.parse(ultima.cuando) < horas * 3_600_000 * 0.9) {
    log(`Copia del libro mayor: la última es reciente (${ultima.cuando}); se deja para el siguiente tic.`);
    await conRegistro('backup', () => ({ rowsAdded: 0, detail: 'reciente, no hacía falta' }));
    return { hecha: false };
  }
  await correrGuion(path.join(GUIONES, 'backup.ts'), { log: (m) => log(`Copia del libro mayor: ${m}`) });
  return { hecha: true };
}

/** El Monte Carlo de las temporadas: guarda el resultado del día en la base, que es de donde lo lee la app. */
export function simulacionProgramada(log: (m: string) => void): Promise<void> {
  return correrGuion(path.join(GUIONES, 'simulacion.ts'), { log });
}
