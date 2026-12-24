// Un trabajo pesado en su propio proceso, para que el servidor siga contestando.
//
// El servidor tiene un solo hilo y node:sqlite es síncrono: una copia de 1,25 GB lo dejaba 156 s sin
// contestar a nada, tampoco a la orden de parar (24-dic). El hijo corre el mismo guion que se usa a mano y
// abre su propia conexión, como las ingestas de resultados (ingest/scheduler.ts).
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVIDOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Un trabajo que tarda más que esto se mata: colgado, no dejaría correr al siguiente. */
const TIEMPO_MAX_MIN = 60;

const vivos = new Map<ChildProcess, { parado: boolean }>();
export const guionesVivos = (): number => vivos.size;

/** Al apagar el servidor (apagado.ts) y, por si acaso, al salir: el hijo no se queda huérfano. */
export function pararGuiones(): void {
  for (const [hijo, estado] of vivos) {
    estado.parado = true;
    hijo.kill('SIGTERM');
  }
}
process.on('exit', pararGuiones);

// eslint-disable-next-line no-control-regex
const sinColor = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, '');

/** Corre un guion de TypeScript y espera a que acabe. Lanza con su última línea de error si falla. */
export function correrGuion(guion: string, opts: { args?: string[]; log?: (m: string) => void; maxMin?: number } = {}): Promise<void> {
  return new Promise((bien, mal) => {
    const hijo = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), guion, ...(opts.args ?? [])], { cwd: SERVIDOR, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const estado = { parado: false };
    vivos.set(hijo, estado);
    const nombre = path.basename(guion);
    let resto = '';
    let errores = '';
    hijo.stdout.on('data', (b: Buffer) => {
      const partes = (resto + b.toString('utf8')).split('\n');
      resto = partes.pop() ?? '';
      for (const l of partes) if (sinColor(l).trim()) opts.log?.(sinColor(l).trim());
    });
    hijo.stderr.on('data', (b: Buffer) => {
      errores = (errores + b.toString('utf8')).slice(-4000);
    });
    const limite = setTimeout(() => hijo.kill('SIGKILL'), (opts.maxMin ?? TIEMPO_MAX_MIN) * 60_000);
    const fin = (e: Error | null) => {
      clearTimeout(limite);
      vivos.delete(hijo);
      if (e) mal(e);
      else bien();
    };
    hijo.once('error', (e) => fin(e));
    hijo.once('close', (codigo, senal) => {
      if (sinColor(resto).trim()) opts.log?.(sinColor(resto).trim());
      if (codigo === 0) return fin(null);
      if (estado.parado) return fin(new Error(`${nombre}: parado al apagar el servidor`));
      const lineas = sinColor(errores).split('\n').map((l) => l.trim()).filter((l) => l && !/ExperimentalWarning|--trace-warnings|^Node\.js v|^at /.test(l));
      const linea = lineas.findLast((l) => /^\w*Error\b/.test(l)) ?? lineas.pop();
      fin(new Error(`${nombre}: ${linea?.replace(/^✗\s*/, '') ?? `terminó con ${senal ?? `código ${codigo}`}`}`));
    });
  });
}
