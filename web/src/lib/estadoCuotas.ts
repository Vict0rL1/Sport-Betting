// El estado global de la app (la píldora) y el de las cuotas de cada deporte, UNA vez para toda la
// pestaña: la píldora y el aviso de cada deporte leen de aquí, sin una petición cada uno.
//
// ===========================================================================
// CUOTAS AL USAR LA APP (investigación del 6-dic)
// ===========================================================================
// Al cargar la app, al volver a su pestaña y al recuperar la red, se avisa al servidor
// (POST /api/cuotas/al-dia): pide en segundo plano los deportes con cuotas viejas, una vez para
// todas las pestañas, y contesta enseguida. Eso es PRESENCIA, no un sondeo: el GET /api/estado que
// se repite cada 5 minutos solo lee y nunca dispara una petición al proveedor. Con la app cerrada o
// la pestaña en segundo plano no se gasta nada.
//
// Mientras algún deporte está «actualizando», el estado se relee cada pocos segundos (un rato como
// mucho), y cuando llegan cuotas nuevas de un deporte se avisa a su pestaña para que vuelva a leer
// sus partidos (`alRenovarCuotas`).

export type EstadoCuotasPantalla = 'sin_datos' | 'sin_clave' | 'actualizando' | 'error' | 'frenado' | 'sin_mercado' | 'viejas' | 'al_dia' | 'sin_consultar';

export interface CuotasDeporte {
  sport: string;
  estado: EstadoCuotasPantalla;
  causa: string | null;
  ultimaConCuotas: string | null;
  ultimaRespuesta: string | null;
  ultimoIntento: string | null;
  proximoReintento: string | null;
  /** El precio real más viejo a la vista (filas por empezar con precio). */
  masAntigua: string | null;
  viejas: boolean;
  viejasTrasHoras: number;
}

export interface EstadoGlobal {
  generado: string;
  cuotas: { modo: 'real' | 'demo'; clave: boolean; restantes: number | null; plan: number | null; ultimaConsulta: string | null; error: string | null };
  cuotasDeportes: CuotasDeporte[];
  deportes: { sport: string; datosHasta: string | null; proximos: number; ultimaCuota: string | null }[];
  resultados: { ultima: string | null; estado: string | null };
  copia: { ultima: string | null };
  errores24h: number;
  trabajosConError: number;
}

const NORMAL_MS = 5 * 60_000;
const DEPRISA_MS = 4_000;
/** Releer deprisa como mucho esto seguido: si algo se queda «actualizando», se vuelve al ritmo normal. */
const DEPRISA_MAX_MS = 5 * 60_000;
/** Dos avisos de presencia seguidos (volver y volver a irse) cuentan como uno. */
const PRESENCIA_MIN_MS = 60_000;

type Oyente = (e: EstadoGlobal) => void;
const oyentes = new Set<Oyente>();
const renovaciones = new Map<string, Set<() => void>>();
let ultimo: EstadoGlobal | null = null;
let temporizador: ReturnType<typeof setTimeout> | undefined;
let deprisaDesde: number | null = null;
let ultimaPresencia = 0;
let instalado = false;
/** Cuándo debía saltar el temporizador: si salta mucho más tarde, el equipo estuvo dormido. */
let esperadoEn = 0;

const huella = (d: CuotasDeporte) => `${d.ultimaConCuotas ?? ''}|${d.ultimaRespuesta ?? ''}`;

/** Lo nuevo de cada deporte: si trae otra respuesta del proveedor, su pestaña vuelve a leer. */
function aplicar(cuotas: CuotasDeporte[], resto?: Omit<EstadoGlobal, 'cuotasDeportes'>): void {
  const antes = new Map((ultimo?.cuotasDeportes ?? []).map((d) => [d.sport, d]));
  const base = resto ?? ultimo;
  if (!base) return;
  ultimo = { ...base, cuotasDeportes: cuotas };
  for (const d of cuotas) {
    const a = antes.get(d.sport);
    if (a && huella(a) !== huella(d)) for (const fn of renovaciones.get(d.sport) ?? []) fn();
  }
  for (const fn of oyentes) fn(ultimo);
  programar();
}

function programar(): void {
  if (temporizador) clearTimeout(temporizador);
  const algunoActualizando = !!ultimo?.cuotasDeportes.some((d) => d.estado === 'actualizando');
  if (algunoActualizando) deprisaDesde ??= Date.now();
  else deprisaDesde = null;
  const deprisa = algunoActualizando && deprisaDesde != null && Date.now() - deprisaDesde < DEPRISA_MAX_MS;
  const ms = deprisa ? DEPRISA_MS : NORMAL_MS;
  esperadoEn = Date.now() + ms;
  temporizador = setTimeout(() => {
    // Una pestaña que sigue a la vista tras dormir el equipo no siempre recibe `visibilitychange`: si el
    // temporizador llega más de un minuto tarde por el reloj de pared, eso también es volver (advisor, 6-dic).
    if (Date.now() - esperadoEn > 60_000 && typeof document !== 'undefined' && document.visibilityState === 'visible') void presencia();
    void leer();
  }, ms);
}

async function leer(): Promise<void> {
  try {
    const r = await fetch('/api/estado');
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as EstadoGlobal;
    const { cuotasDeportes, ...resto } = j;
    aplicar(cuotasDeportes ?? [], resto);
  } catch {
    programar();
  }
}

/** La app se está usando: el servidor decide qué deportes tienen cuotas viejas y las pide. */
async function presencia(): Promise<void> {
  if (Date.now() - ultimaPresencia < PRESENCIA_MIN_MS) return;
  ultimaPresencia = Date.now();
  try {
    const r = await fetch('/api/cuotas/al-dia', { method: 'POST' });
    if (!r.ok) return;
    const j = (await r.json()) as { iniciados: string[]; deportes: CuotasDeporte[] };
    if (ultimo) aplicar(j.deportes);
    else await leer();
  } catch {
    // Sin red: el aviso de «online» lo vuelve a intentar.
  }
}

function instalar(): void {
  if (instalado || typeof window === 'undefined') return;
  instalado = true;
  void leer().then(() => presencia());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    void presencia();
    void leer();
  });
  window.addEventListener('online', () => {
    ultimaPresencia = 0;
    void presencia();
  });
  // Volver a la ventana (o a la página desde el historial) también es presencia; el límite de una por
  // minuto evita repetirla.
  window.addEventListener('focus', () => void presencia());
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) void presencia();
  });
}

export function suscribirEstado(fn: Oyente): () => void {
  instalar();
  oyentes.add(fn);
  if (ultimo) fn(ultimo);
  return () => oyentes.delete(fn);
}

/** Avisa cuando llegan cuotas nuevas de un deporte (para volver a leer sus partidos). */
export function alRenovarCuotas(sport: string, fn: () => void): () => void {
  instalar();
  const s = renovaciones.get(sport) ?? new Set();
  s.add(fn);
  renovaciones.set(sport, s);
  return () => s.delete(fn);
}

/** Para los tests: el estado que se acaba de aplicar. */
export function _aplicarParaTest(e: EstadoGlobal | null, cuotas?: CuotasDeporte[]): void {
  if (e === null) {
    ultimo = null;
    return;
  }
  const { cuotasDeportes, ...resto } = e;
  aplicar(cuotas ?? cuotasDeportes, resto);
  if (temporizador) clearTimeout(temporizador);
}
