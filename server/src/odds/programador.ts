// El programador de cuotas: cuándo se piden, a quién, y qué se le dice a la pantalla.
//
// ===========================================================================
// POR QUÉ (investigación del 6-dic)
// ===========================================================================
// «Después de un día sin usar la app las cuotas desaparecen y tengo que correr `npm run odds`.»
// Lo que el código hacía, comprobado:
//
//   · `npm run odds` pide como MANUAL, que se salta el freno de ritmo mensual. El ciclo de fondo no:
//     cuando lo gastado en el mes va por delante de la línea, el fondo deja de preguntar. Frenado
//     no pregunta nunca, así que tampoco se entera de que el plan se renovó (ver oddsQuota.ts).
//   · el ciclo era UN setTimeout que se volvía a armar al final de la pasada. Lo que lanzara fuera
//     de sus try (leer el cupo, contar filas) lo dejaba sin armar para siempre, y un fallo temporal
//     (sin red al despertar el equipo) esperaba el intervalo entero, doce horas con el
//     AUTO_REFRESH_MINUTES=720 del .env.example de antes.
//   · el tenis vaciaba su tabla ANTES de preguntar: una pasada frenada ponía la demostración.
//
// Y una hipótesis que no se puede comprobar desde aquí: en macOS, los temporizadores de Node cuentan
// el tiempo DESPIERTO, así que un intervalo de 12 h con el portátil dormido puede tardar días.
//
// ===========================================================================
// QUÉ HACE AHORA
// ===========================================================================
//   1. UN LATIDO cada minuto mira el RELOJ DE PARED. Al despertar, el primer latido ve que el ciclo
//      venció y lo corre. Lo que lance un ciclo se recoge; el latido no se desarma nunca.
//   2. AL USAR LA APP (cargarla o volver a su pestaña: presencia, nunca un sondeo), cada deporte cuyas
//      cuotas tengan más de CUOTAS_AL_USAR_MINUTOS se pide otra vez, con su clase de gasto («uso»:
//      sin freno de ritmo, con reserva y tope diario). Es lo que sustituye a `npm run odds`.
//   3. FALLOS TEMPORALES (sin red, proveedor caído, demasiadas peticiones seguidas): reintentos a los
//      2, 4, 8, 16 y 32 minutos, y después el ritmo normal. Nunca se apaga: el ciclo siguiente vuelve
//      a probar. Los fallos que no se arreglan esperando (clave inválida, sin créditos) no reintentan
//      deprisa.
//   4. UNA PETICIÓN POR DEPORTE A LA VEZ, compartida por el ciclo, el botón ↻ de cada pestaña y las
//      pestañas que vuelven a la vez.
//   5. El estado vive en la base (meta), no en memoria: un servidor que launchd relanza cada 30 s no
//      gasta un ciclo por relanzamiento, y la frescura sale de lo que la ingesta guarda, así que lo
//      que trae `npm run odds` desde otro proceso también cuenta.
//
// Lo que NO hace: pedir cuotas con el equipo apagado o dormido. Nada corre entonces; al volver, el
// primer latido o la primera visita las renuevan.

import { getMeta, setMeta } from '../db.ts';
import { OddsApiError } from '../oddsApi.ts';
import { OddsBudgetSkip, type ModoGasto } from '../oddsQuota.ts';
import { readKeyOutcomes, readOddsReason, type SportPrefix } from '../oddsReason.ts';
import type { SportId } from '../sports.ts';

export type Motivo = 'fondo' | 'reintento' | 'uso' | 'manual';

/**
 * Lo que pasó la última vez, en una palabra que la pantalla traduce:
 *   con_cuotas         el proveedor contestó con precios.
 *   sin_mercado        contestó y no hay precios publicados (entre jornadas, fuera de temporada). No es un fallo.
 *   frenado            la app no llegó a preguntar para no gastarse el plan (o el tope diario de «uso»).
 *   error_transitorio  sin red, proveedor caído, demasiadas peticiones: se reintenta solo.
 *   error              algo que no se arregla esperando: clave inválida, sin créditos, petición mal formada.
 *   sin_clave          no hay ODDS_API_KEY.
 */
export type Resultado = 'con_cuotas' | 'sin_mercado' | 'frenado' | 'error_transitorio' | 'error' | 'sin_clave';

export interface EstadoDeporte {
  sport: SportId;
  /** Cuándo se empezó la última petición (se apunta ANTES de pedir). */
  ultimoIntento: string | null;
  ultimoMotivo: Motivo | null;
  /** La última vez que el proveedor CONTESTÓ (con precios o sin ellos). */
  ultimaRespuesta: string | null;
  /** La última vez que llegaron precios. La hora que se enseña como «cuotas de …». */
  ultimaConCuotas: string | null;
  resultado: Resultado | null;
  /** El código de la causa: sin_red, limite_ritmo, presupuesto, clave_invalida… Nunca texto del proveedor. */
  causa: string | null;
  fallosSeguidos: number;
  proximoReintento: string | null;
  /**
   * El precio real MÁS VIEJO a la vista (filas por empezar, con precio). Se calcula al leer, no se
   * guarda: una liga que no contestó conserva sus filas viejas aunque otra del mismo deporte acabe de
   * contestar, y «al día» no puede salir de la más nueva (quant-reviewer, 6-dic).
   */
  masAntigua: string | null;
}

export interface DefDeporte {
  sport: SportId;
  prefijo: SportPrefix;
  /** ¿Hay archivo para este deporte? Sin él no se piden cuotas (no habría con qué predecir). */
  hayDatos: () => boolean;
  /** La ingesta de siempre, con la clase de gasto que toque. */
  refrescar: (modo: ModoGasto) => Promise<unknown>;
  /** El `updated_at` más viejo de las filas reales con precio por empezar (ver `EstadoDeporte.masAntigua`). */
  masAntigua?: () => string | null;
}

export interface ResultadoRefresco {
  sport: SportId;
  resultado: Resultado;
  valor: unknown;
  error: unknown;
  /** Unas claves contestaron y otras no (o se frenaron): lo gastado no es el de un deporte entero. */
  parcial: boolean;
  /** Se unió a una petición que ya estaba en marcha: su gasto no es de este ciclo. */
  unido: boolean;
}

export const REINTENTOS_MAX = 5;
const REINTENTO_BASE_MIN = 2;
/** Más allá del último reintento posible: un `proximoReintento` más lejano es un reloj que se corrigió. */
const REINTENTO_MAX_ESPERA_MIN = REINTENTO_BASE_MIN * 2 ** REINTENTOS_MAX;
/**
 * Lo renovado hace menos de esto no se vuelve a pagar en el ciclo de fondo. Corto a propósito: tras el
 * ciclo apuesta el banco de papel, y con medio intervalo los precios llegaban con horas (quant y
 * data-guardian, 6-dic).
 */
const SALTO_CICLO_MAX_MIN = 15;
const LATIDO_MS = 60_000;
const TRANSITORIOS = new Set(['sin_red', 'error_proveedor', 'limite_ritmo', 'respuesta_invalida', 'fuente_falla', 'desconocido']);

// En el libro mayor (db/tables.ts). Un prefijo propio y raro: «cuotas:» sale en cualquier texto, y la
// comprobación de la historia publicada busca los prefijos del libro mayor (data-guardian, 6-dic).
const CLAVE_ESTADO = (s: SportId) => `programador-cuotas:estado:${s}`;
const CLAVE_CICLO = 'programador-cuotas:ultimoCiclo';

// ---------------------------------------------------------------------------
// El estado, en la base
// ---------------------------------------------------------------------------
function vacio(sport: SportId): EstadoDeporte {
  return { sport, ultimoIntento: null, ultimoMotivo: null, ultimaRespuesta: null, ultimaConCuotas: null, resultado: null, causa: null, fallosSeguidos: 0, proximoReintento: null, masAntigua: null };
}

function guardado(sport: SportId): EstadoDeporte {
  try {
    const v = JSON.parse(getMeta(CLAVE_ESTADO(sport)) ?? 'null') as Partial<EstadoDeporte> | null;
    return v ? { ...vacio(sport), ...v, sport, masAntigua: null } : vacio(sport);
  } catch {
    return vacio(sport);
  }
}

const masTarde = (a: string | null, b: string | null): string | null => (!a ? b : !b ? a : a > b ? a : b);

/**
 * El estado de un deporte: lo que guardó el programador, y además lo que dejó escrito la ingesta en
 * cualquier proceso (`npm run odds` incluido). Una respuesta del proveedor es fresca la traiga quien
 * la traiga.
 */
export function leerEstado(def: Pick<DefDeporte, 'sport' | 'prefijo' | 'masAntigua'>): EstadoDeporte {
  const e = guardado(def.sport);
  let masAntigua: string | null = null;
  try {
    masAntigua = def.masAntigua?.() ?? null;
  } catch {
    masAntigua = null; // sin la tabla no se sabe; lo demás del estado sigue valiendo
  }
  let respuesta: string | null = null;
  let conCuotas: string | null = null;
  for (const o of readKeyOutcomes(def.prefijo)) {
    if (!o.ok || !o.at) continue;
    respuesta = masTarde(respuesta, o.at);
    if (o.conPrecio > 0) conCuotas = masTarde(conCuotas, o.at);
  }
  return { ...e, ultimaRespuesta: masTarde(e.ultimaRespuesta, respuesta), ultimaConCuotas: masTarde(e.ultimaConCuotas, conCuotas), masAntigua };
}

function escribir(e: EstadoDeporte): void {
  // `masAntigua` se calcula al leer; guardarla la dejaría vieja.
  const { masAntigua: _calculada, ...guardar } = e;
  setMeta(CLAVE_ESTADO(e.sport), JSON.stringify(guardar));
}

// ---------------------------------------------------------------------------
// Qué pasó: de la evidencia que guarda la ingesta, nunca del texto del proveedor
// ---------------------------------------------------------------------------
export function clasificar(def: DefDeporte, desde: string, error: unknown): { resultado: Resultado; causa: string | null; parcial: boolean } {
  // Lo que contestó cada clave EN ESTA PASADA: la ingesta sella cada resultado con la hora de verdad
  // (no con el reloj del programador), y reescribe la lista entera cuando pregunta.
  const os = readKeyOutcomes(def.prefijo).filter((o) => !!o.at && o.at >= desde);
  const ok = os.filter((o) => o.ok);
  const parcial = ok.length > 0 && ok.length < os.length;
  // Si el proveedor contestó y lo que falló después es NUESTRO (guardar el histórico, la base), se dice
  // lo que contestó y no se reintenta: cada reintento volvía a pagar el deporte entero (data-guardian, 6-dic).
  if (ok.length > 0) {
    if (ok.some((o) => o.conPrecio > 0)) return { resultado: 'con_cuotas', causa: null, parcial };
    return { resultado: 'sin_mercado', causa: 'sin_eventos', parcial };
  }
  if (error !== undefined) {
    if (error instanceof OddsBudgetSkip) return { resultado: 'frenado', causa: error.freno, parcial: false };
    if (error instanceof OddsApiError) {
      if (error.kind === 'sin_clave') return { resultado: 'sin_clave', causa: 'sin_clave', parcial: false };
      return { resultado: TRANSITORIOS.has(error.kind) ? 'error_transitorio' : 'error', causa: error.kind, parcial: false };
    }
    // Algo que no es del proveedor (la base, un fichero): no se sabe; se reintenta con su límite.
    return { resultado: 'error_transitorio', causa: 'desconocido', parcial: false };
  }
  if (os.length > 0) {
    if (os.every((o) => o.kind === 'presupuesto')) return { resultado: 'frenado', causa: os[0].freno ?? 'ritmo', parcial: false };
    const transitorio = os.find((o) => o.kind && TRANSITORIOS.has(o.kind));
    if (transitorio) return { resultado: 'error_transitorio', causa: transitorio.kind, parcial: false };
    return { resultado: 'error', causa: os.find((o) => !o.ok)?.kind ?? 'error_proveedor', parcial: false };
  }
  // La pasada no preguntó a ninguna clave: la causa que dejó escrita la ingesta dice por qué.
  switch (readOddsReason(def.prefijo).reason) {
    case 'sin_clave':
      return { resultado: 'sin_clave', causa: 'sin_clave', parcial: false };
    case 'fuente_falla':
      return { resultado: 'error_transitorio', causa: 'fuente_falla', parcial: false };
    case 'presupuesto':
      return { resultado: 'frenado', causa: 'ritmo', parcial: false };
    case 'sin_ligas':
      return { resultado: 'sin_mercado', causa: 'sin_ligas', parcial: false };
    case 'sin_eventos':
      return { resultado: 'sin_mercado', causa: 'sin_eventos', parcial: false };
    default:
      // No preguntó ni dejó causa: no hay prueba de precios nuevos, así que no se dice que los haya.
      return { resultado: 'sin_mercado', causa: null, parcial: false };
  }
}

/** La clase de gasto de cada motivo. Un reintento paga como lo que reintenta. */
function modoDe(motivo: Motivo, anterior: Motivo | null): ModoGasto {
  if (motivo === 'manual') return true;
  if (motivo === 'uso') return 'uso';
  if (motivo === 'reintento') return anterior === 'uso' || anterior === 'manual' ? 'uso' : false;
  return false;
}

// ---------------------------------------------------------------------------
// ¿Toca? Reglas puras, con el reloj que se les dé
// ---------------------------------------------------------------------------
/**
 * Minutos desde `iso`. Sin hora, o con una hora en el FUTURO (un reloj que se corrigió), cuenta como
 * viejísima: si no, todo quedaba congelado hasta que llegara esa hora (data-guardian, 6-dic).
 */
const DESFASE_TOLERADO_MIN = 5;
const edadMin = (iso: string | null, ahora: Date): number => {
  if (!iso) return Infinity;
  const m = (ahora.getTime() - Date.parse(iso)) / 60_000;
  if (!Number.isFinite(m) || m < -DESFASE_TOLERADO_MIN) return Infinity;
  return Math.max(0, m); // unos segundos de desfase entre relojes no son el futuro
};

/** ¿Todo lo que hay a la vista de este deporte se renovó hace menos de `min`? */
const frescoHace = (e: EstadoDeporte, ahora: Date, min: number): boolean =>
  edadMin(e.ultimaRespuesta, ahora) < min && (e.masAntigua == null || edadMin(e.masAntigua, ahora) < min);

/** ¿Hay que pedir este deporte porque alguien está usando la app? */
export function tocaPorUso(e: EstadoDeporte, ahora: Date, usoMin: number): boolean {
  if (usoMin <= 0) return false;
  if (frescoHace(e, ahora, usoMin)) return false; // fresco (con precios o sin mercado), y nada viejo a la vista
  if (esperaReintento(e, ahora)) return false;
  // Se probó hace poco y no contestó: no se repite en cada visita. Lo frenado por el FONDO sí: el
  // freno de ritmo es justo lo que «uso» se salta. Lo frenado por el propio tope de «uso» (o la
  // reserva), no: repetirlo en cada visita solo apuntaba filas de ingesta (security-reviewer, 6-dic).
  if (!(e.resultado === 'frenado' && e.ultimoMotivo === 'fondo') && edadMin(e.ultimoIntento, ahora) < usoMin) return false;
  return true;
}

export function tocaReintento(e: EstadoDeporte, ahora: Date): boolean {
  if (e.resultado !== 'error_transitorio' || !e.proximoReintento) return false;
  return !esperaReintento(e, ahora);
}

/**
 * ¿Hay un reintento programado al que toca esperar? Uno más lejano que el último reintento posible es un
 * reloj que se corrigió: no se espera (data-guardian, 6-dic).
 */
function esperaReintento(e: EstadoDeporte, ahora: Date): boolean {
  if (e.resultado !== 'error_transitorio' || !e.proximoReintento) return false;
  const falta = (Date.parse(e.proximoReintento) - ahora.getTime()) / 60_000;
  return Number.isFinite(falta) && falta > 0 && falta <= REINTENTO_MAX_ESPERA_MIN;
}

/** Cuándo toca el reintento número `fallos` (1 = el primero), o null si ya no quedan. */
const reintentoTras = (fallos: number, desde: Date): string | null =>
  fallos <= REINTENTOS_MAX ? new Date(desde.getTime() + REINTENTO_BASE_MIN * 2 ** (fallos - 1) * 60_000).toISOString() : null;

// ---------------------------------------------------------------------------
// Una petición por deporte a la vez (en este proceso)
// ---------------------------------------------------------------------------
const enVuelo = new Map<SportId, { motivo: Motivo; promesa: Promise<ResultadoRefresco> }>();

export function estaEnVuelo(sport: SportId): boolean {
  return enVuelo.has(sport);
}

async function ejecutar(def: DefDeporte, motivo: Motivo, ahora: () => Date): Promise<ResultadoRefresco> {
  const previo = guardado(def.sport);
  // Se apunta ANTES de pedir: si el proceso muere a mitad, el siguiente sabe que ya se intentó. Un
  // reintento apunta además que cuenta, y cuándo sería el siguiente: si no, un servidor que launchd
  // relanza a mitad de un reintento lo repetía en cada arranque (data-guardian, 6-dic).
  const t0 = ahora();
  const inicio = t0.toISOString();
  escribir({
    ...previo,
    ultimoIntento: inicio,
    ultimoMotivo: motivo === 'reintento' ? previo.ultimoMotivo : motivo,
    ...(motivo === 'reintento' ? { fallosSeguidos: previo.fallosSeguidos + 1, proximoReintento: reintentoTras(previo.fallosSeguidos + 1, t0) } : {}),
  });
  // La hora de verdad, no la del reloj inyectado: es con la que la ingesta sella lo que contesta.
  const desde = new Date().toISOString();
  let valor: unknown;
  let error: unknown;
  try {
    valor = await def.refrescar(modoDe(motivo, previo.ultimoMotivo));
  } catch (e) {
    error = e ?? new Error('fallo sin detalle');
  }
  const { resultado, causa, parcial } = clasificar(def, desde, error);
  const fin = ahora();
  const e: EstadoDeporte = { ...guardado(def.sport), resultado, causa };
  if (resultado === 'con_cuotas' || resultado === 'sin_mercado') {
    e.ultimaRespuesta = fin.toISOString();
    if (resultado === 'con_cuotas') e.ultimaConCuotas = fin.toISOString();
    e.fallosSeguidos = 0;
    e.proximoReintento = null;
  } else if (resultado === 'error_transitorio') {
    // Una pasada nueva (ciclo, visita, botón) empieza la tanda de reintentos otra vez.
    e.fallosSeguidos = motivo === 'reintento' ? previo.fallosSeguidos + 1 : 1;
    e.proximoReintento = reintentoTras(e.fallosSeguidos, fin);
  } else {
    e.fallosSeguidos = 0;
    e.proximoReintento = null;
  }
  escribir(e);
  return { sport: def.sport, resultado, valor, error, parcial, unido: false };
}

/**
 * Refresca un deporte, o se une a la petición que ya esté en marcha. Si la que estaba era del fondo y
 * se frenó, quien llega con más derecho (una visita, el botón) vuelve a pedir con el suyo.
 */
export async function refrescarUno(def: DefDeporte, motivo: Motivo, ahora: () => Date = () => new Date()): Promise<ResultadoRefresco> {
  const actual = enVuelo.get(def.sport);
  if (actual) {
    const r = await actual.promesa;
    // El manual se salta el tope de «uso» y entra en la reserva: si lo que estaba en marcha se frenó y no
    // era manual, se vuelve a pedir como manual (security-reviewer, 6-dic). «Uso» solo sobre el fondo.
    const masDerecho =
      (motivo === 'manual' && actual.motivo !== 'manual') ||
      (motivo === 'uso' && (actual.motivo === 'fondo' || actual.motivo === 'reintento'));
    if (!(masDerecho && r.resultado === 'frenado')) return { ...r, unido: true };
    return refrescarUno(def, motivo, ahora);
  }
  const promesa = ejecutar(def, motivo, ahora).finally(() => enVuelo.delete(def.sport));
  enVuelo.set(def.sport, { motivo, promesa });
  return promesa;
}

// ---------------------------------------------------------------------------
// El programador
// ---------------------------------------------------------------------------
export interface OpcionesProgramador {
  deportes: DefDeporte[];
  ahora?: () => Date;
  /** Minutos entre ciclos de fondo (0 = sin ciclo de fondo). Se pregunta en cada latido: es adaptativo. */
  intervaloFondoMin: () => number;
  /** CUOTAS_AL_USAR_MINUTOS (0 = no se pide al usar la app). */
  usoMin: () => number;
  clave: () => boolean;
  log?: (m: string) => void;
}

export interface ResumenCiclo {
  resultados: ResultadoRefresco[];
  /** ¿Se pidieron todos los deportes con archivo? Solo entonces el gasto medido es el de un ciclo. */
  completo: boolean;
}

export function crearProgramador(o: OpcionesProgramador) {
  const ahora = o.ahora ?? (() => new Date());
  let log = o.log ?? (() => {});
  let alTerminar: (r: ResumenCiclo) => unknown = () => {};
  let alEmpezar: () => unknown = () => {};
  let latido: ReturnType<typeof setInterval> | undefined;
  let ocupado = false;
  let pasadaUso: Promise<void> | null = null;
  const porSport = new Map(o.deportes.map((d) => [d.sport, d]));

  const conDatos = (): DefDeporte[] =>
    o.deportes.filter((d) => {
      try {
        return d.hayDatos();
      } catch {
        return false;
      }
    });

  async function ciclo(): Promise<void> {
    const intervalo = o.intervaloFondoMin();
    const t = ahora();
    const ventana = Math.min(intervalo / 2, SALTO_CICLO_MAX_MIN);
    const resultados: ResultadoRefresco[] = [];
    // Completo solo si el bucle llega al final sin saltarse ni perder ningún deporte: un ciclo que no pudo
    // ni apuntarse no mide nada (data-guardian, 6-dic).
    let completo = false;
    let saltado = false;
    try {
      setMeta(CLAVE_CICLO, t.toISOString()); // antes de pedir: ver `ejecutar`
      try {
        alEmpezar();
      } catch (e) {
        log(`Antes del ciclo de cuotas: ${(e as Error).message}`);
      }
      for (const d of conDatos()) {
        // Un deporte que falla antes de preguntar (la base ocupada por otro proceso, por ejemplo) no
        // corta el ciclo: los demás se piden y lo de después del ciclo corre (data-guardian, 6-dic).
        try {
          // Lo que una visita o el botón acaban de renovar (TODO lo que hay a la vista) no se vuelve a pagar.
          if (frescoHace(leerEstado(d), t, ventana)) {
            saltado = true;
            continue;
          }
          resultados.push(await refrescarUno(d, 'fondo', ahora));
        } catch (e) {
          saltado = true;
          log(`Cuotas (ciclo) ${d.sport}: ${(e as Error).message}`);
        }
      }
      completo = !saltado && resultados.length > 0;
    } finally {
      // Solo un ciclo entero, que preguntó a todo y obtuvo respuesta de todo, mide lo que cuesta un ciclo
      // (quant y data-guardian, 6-dic): uno frenado, a medias o unido a otra petición lo acortaba.
      if (resultados.some((r) => (r.resultado !== 'con_cuotas' && r.resultado !== 'sin_mercado') || r.parcial || r.unido)) completo = false;
      log(`Cuotas (ciclo): ${resultados.map((r) => `${r.sport}=${r.resultado}`).join(' · ') || 'nada que pedir'}`);
      try {
        await alTerminar({ resultados, completo });
      } catch (e) {
        log(`Después del ciclo de cuotas: ${(e as Error).message}`);
      }
    }
  }

  /** Un latido: el ciclo si venció por el reloj de pared; si no, los reintentos que toquen. */
  async function tic(): Promise<void> {
    if (ocupado) return;
    ocupado = true;
    try {
      const intervalo = o.intervaloFondoMin();
      // Fondo apagado (AUTO_REFRESH_MINUTES=0): el latido no pide nada por su cuenta, tampoco reintentos.
      // Lo que falle al abrir la app se vuelve a probar en la próxima visita (security-reviewer, 6-dic).
      if (intervalo <= 0) return;
      const ultimo = getMeta(CLAVE_CICLO);
      if (edadMin(ultimo, ahora()) >= intervalo) {
        await ciclo();
        return;
      }
      for (const d of conDatos()) {
        try {
          if (tocaReintento(leerEstado(d), ahora())) {
            const r = await refrescarUno(d, 'reintento', ahora);
            log(`Cuotas (reintento ${d.sport}): ${r.resultado}`);
          }
        } catch (e) {
          log(`Cuotas (reintento ${d.sport}): ${(e as Error).message}`);
        }
      }
    } catch (e) {
      log(`Latido de cuotas: ${(e as Error).message}`);
    } finally {
      ocupado = false;
    }
  }

  /**
   * Alguien está usando la app: pide en segundo plano los deportes con cuotas viejas y devuelve
   * cuáles. No espera a que terminen: la pantalla sigue con lo que tiene, marcado como viejo.
   */
  function alDia(): SportId[] {
    if (!o.clave() || o.usoMin() <= 0 || pasadaUso) return [];
    const t = ahora();
    const toca = conDatos().filter((d) => !enVuelo.has(d.sport) && tocaPorUso(leerEstado(d), t, o.usoMin()));
    if (toca.length === 0) return [];
    pasadaUso = (async () => {
      for (const d of toca) {
        // Se vuelve a mirar justo antes: mientras se pedía el anterior, el botón ↻ o el ciclo pueden
        // haberlo renovado ya (si no, se pagaba dos veces).
        if (!tocaPorUso(leerEstado(d), ahora(), o.usoMin()) && !enVuelo.has(d.sport)) continue;
        try {
          const r = await refrescarUno(d, 'uso', ahora);
          log(`Cuotas (al usar la app) ${d.sport}: ${r.resultado}`);
        } catch (e) {
          log(`Cuotas (al usar la app) ${d.sport}: ${(e as Error).message}`);
        }
      }
    })().finally(() => {
      pasadaUso = null;
    });
    return toca.map((d) => d.sport);
  }

  return {
    tic,
    alDia,
    /** Para el botón ↻ y la API: pide ya, o se une a lo que esté en marcha. */
    refrescar(sport: SportId, motivo: Motivo = 'manual'): Promise<ResultadoRefresco> {
      const d = porSport.get(sport);
      if (!d) return Promise.reject(new Error(`deporte sin cuotas: ${sport}`));
      return refrescarUno(d, motivo, ahora);
    },
    estado(): (EstadoDeporte & { actualizando: boolean; conDatos: boolean })[] {
      const con = new Set(conDatos().map((d) => d.sport));
      return o.deportes.map((d) => ({ ...leerEstado(d), actualizando: enVuelo.has(d.sport), conDatos: con.has(d.sport) }));
    },
    alTerminarCiclo(fn: (r: ResumenCiclo) => unknown): void {
      alTerminar = fn;
    },
    alEmpezarCiclo(fn: () => unknown): void {
      alEmpezar = fn;
    },
    fijarLog(fn: (m: string) => void): void {
      log = fn;
    },
    /** El primer latido ya (arranque), y uno por minuto. `unref`: no retiene el proceso al apagarlo. */
    arrancar(): void {
      if (latido) return;
      void tic();
      latido = setInterval(() => void tic(), LATIDO_MS);
      latido.unref?.();
    },
    parar(): void {
      if (latido) clearInterval(latido);
      latido = undefined;
    },
    /** Para los tests: esperar a que termine lo que está en marcha. */
    async esperar(): Promise<void> {
      while (pasadaUso || enVuelo.size) {
        await Promise.allSettled([pasadaUso, ...[...enVuelo.values()].map((v) => v.promesa)]);
      }
    },
  };
}

export type Programador = ReturnType<typeof crearProgramador>;
