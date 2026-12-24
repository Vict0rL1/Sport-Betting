// Los siete deportes con cuotas, UNA vez, y el programador que comparten el ciclo de fondo, el botón ↻
// de cada pestaña y «al usar la app» (ver programador.ts). Antes la lista vivía en el ciclo de
// index.ts y cada ruta /refresh llamaba a su ingesta por su cuenta: dos pestañas y el ciclo a la vez
// eran tres peticiones al proveedor por la misma liga.
import { env } from '../config.ts';
import { countRows } from '../repo.ts';
import { getDb } from '../db.ts';
import { refreshOdds as refrescarTenis } from '../ingest/odds.ts';
import { refreshFootballOdds } from '../football/ingest/odds.ts';
import { refreshBasketballOdds } from '../basketball/ingest/odds.ts';
import { refreshBaseballOdds } from '../baseball/ingest/odds.ts';
import { refreshOdds as refrescarNfl } from '../nfl/ingest/odds.ts';
import { refrescarCuotas as refrescarNhl } from '../nhl/proximos.ts';
import { refrescarCuotas as refrescarUfc } from '../ufc/proximos.ts';
import { registrarCuotas } from './metricas.ts';
import { crearProgramador, type DefDeporte, type Programador } from './programador.ts';
import type { SportId } from '../sports.ts';

/**
 * `registrarCuotas` mide cada pasada automática (peticiones, fallos, latencia) igual que antes. El
 * botón ↻ (manual) va sin envolver, como antes: envuelto, un fallo al guardar el histórico pasaba de
 * 200 a 500, dejaba una fila de ingesta por clic y avisaba de «trabajo fallido» (security-reviewer, 6-dic).
 */
const def = (
  sport: SportId,
  prefijo: DefDeporte['prefijo'],
  tabla: string,
  proximos: { tabla: string; precio: string },
  metrica: string,
  fn: DefDeporte['refrescar'],
): DefDeporte => ({
  sport,
  prefijo,
  hayDatos: () => countRows(tabla) > 0,
  refrescar: (modo) => (modo === true ? fn(modo) : registrarCuotas(metrica, () => fn(modo) as Promise<{ count?: number; source?: string } | number>)),
  // El precio real más viejo a la vista: las filas por empezar, con precio, que no son de demostración.
  // Tabla y columna son literales de aquí abajo, nunca de una petición.
  masAntigua: () =>
    (getDb().prepare(`SELECT MIN(updated_at) AS m FROM ${proximos.tabla} WHERE source <> 'fixture' AND ${proximos.precio} IS NOT NULL AND commence_time >= ?`).get(new Date().toISOString()) as { m: string | null } | undefined)?.m ?? null,
});

/** En el orden del ciclo de siempre. La UFC, solo con su archivo (sin él no se sabe qué cartelera es suya). */
export const DEPORTES_CUOTAS: DefDeporte[] = [
  def('tennis', '', 'players', { tabla: 'upcoming_matches', precio: 'p1_odds' }, 'odds:tenis', (m) => refrescarTenis(m)),
  def('basketball', 'bb_', 'bb_teams', { tabla: 'bb_upcoming', precio: 'home_odds' }, 'odds:baloncesto', (m) => refreshBasketballOdds(m)),
  def('football', 'fb_', 'fb_teams', { tabla: 'fb_upcoming', precio: 'odds_home' }, 'odds:futbol', (m) => refreshFootballOdds(m)),
  def('baseball', 'bsb_', 'bsb_teams', { tabla: 'bsb_upcoming', precio: 'odds_home' }, 'odds:beisbol', (m) => refreshBaseballOdds(m)),
  def('nfl', 'naf_', 'naf_teams', { tabla: 'naf_upcoming', precio: 'odds_home' }, 'odds:nfl', (m) => refrescarNfl(m)),
  def('nhl', 'nhl_', 'nhl_games', { tabla: 'nhl_upcoming', precio: 'odds_home' }, 'odds:nhl', (m) => refrescarNhl(m)),
  def('ufc', 'ufc_', 'ufc_fights', { tabla: 'ufc_upcoming', precio: 'odds_home' }, 'odds:ufc', (m) => refrescarUfc(m)),
];

let intervalo: () => number = () => env.autoRefreshMinutes;
let unico: Programador | null = null;

/** El programador de este proceso. Las rutas lo usan aunque el ciclo de fondo esté apagado. */
export function programadorCuotas(): Programador {
  unico ??= crearProgramador({
    deportes: DEPORTES_CUOTAS,
    intervaloFondoMin: () => intervalo(),
    usoMin: () => env.cuotasAlUsarMinutos,
    clave: () => !!env.oddsApiKey,
  });
  return unico;
}

/** index.ts le da el intervalo adaptativo (el del plan, o el fijado en AUTO_REFRESH_MINUTES). */
export function fijarIntervaloFondo(fn: () => number): void {
  intervalo = fn;
}

/**
 * El botón ↻ de una pestaña: pide ya (o se une a lo que esté en marcha) y devuelve lo mismo que la
 * ingesta. Un fallo de la ingesta sigue llegando como error a la ruta, como antes.
 */
export async function refrescarAMano<T>(sport: SportId): Promise<T> {
  const r = await programadorCuotas().refrescar(sport, 'manual');
  if (r.error !== undefined) throw r.error;
  return r.valor as T;
}

// ---------------------------------------------------------------------------
// Lo que la pantalla necesita saber de las cuotas de cada deporte
// ---------------------------------------------------------------------------
/**
 * Una palabra por deporte, de peor a mejor información, que la web traduce (es.ts / en.ts):
 *   sin_datos      no hay archivo de este deporte: no se piden cuotas.
 *   sin_clave      no hay ODDS_API_KEY: lo que se ve es demostración.
 *   actualizando   hay una petición en marcha ahora mismo.
 *   error          el proveedor falló (con `proximoReintento` si se reintenta solo).
 *   frenado        la app no preguntó para no gastarse el plan (o el tope diario de «al usar»).
 *   sin_mercado    el proveedor contestó y no publica precios ahora: no es un fallo.
 *   viejas         las últimas cuotas reales tienen más de `viejasTrasHoras`: no son las actuales.
 *   al_dia         cuotas reales recientes.
 *   sin_consultar  aún no se ha preguntado nunca.
 * Las cuotas que se enseñan con `error` o `frenado` siguen siendo las de `ultimaConCuotas`, y
 * `viejas` dice si ya pasaron del umbral: la pantalla nunca las presenta como actuales.
 */
export type EstadoCuotasPantalla = 'sin_datos' | 'sin_clave' | 'actualizando' | 'error' | 'frenado' | 'sin_mercado' | 'viejas' | 'al_dia' | 'sin_consultar';

export interface CuotasDeporte {
  sport: SportId;
  estado: EstadoCuotasPantalla;
  /** Código de la causa (sin_red, limite_ritmo, presupuesto, clave_invalida…), nunca texto del proveedor. */
  causa: string | null;
  ultimaConCuotas: string | null;
  ultimaRespuesta: string | null;
  ultimoIntento: string | null;
  proximoReintento: string | null;
  /** El precio real más viejo a la vista (filas por empezar con precio), o null si no hay ninguno. */
  masAntigua: string | null;
  /**
   * ¿Hay a la vista algún precio real que pasa del umbral? El mismo con el que el banco de papel no
   * apuesta, y por fila, como el banco: no por la última liga que contestó (quant-reviewer, 6-dic).
   */
  viejas: boolean;
  viejasTrasHoras: number;
}

export function cuotasPorDeporte(ahora = new Date(), viejasTrasHoras = 6): CuotasDeporte[] {
  const clave = !!env.oddsApiKey;
  return programadorCuotas()
    .estado()
    .map((e) => {
      // Con filas a la vista, manda la más vieja; sin ninguna, la última vez que llegaron precios.
      const referencia = e.masAntigua ?? e.ultimaConCuotas;
      const edadH = referencia ? (ahora.getTime() - Date.parse(referencia)) / 3_600_000 : null;
      const viejas = edadH != null && edadH > viejasTrasHoras;
      let estado: EstadoCuotasPantalla;
      if (!e.conDatos) estado = 'sin_datos';
      else if (!clave) estado = 'sin_clave';
      else if (e.actualizando) estado = 'actualizando';
      else if (e.resultado === 'error' || e.resultado === 'error_transitorio') estado = 'error';
      else if (e.resultado === 'frenado') estado = 'frenado';
      else if (e.resultado === 'sin_clave') estado = 'sin_clave';
      // Precios viejos a la vista ganan a «sin mercado» y a «al día»: nunca pasan por actuales.
      else if (viejas && e.masAntigua) estado = 'viejas';
      else if (e.resultado === 'sin_mercado') estado = 'sin_mercado';
      else if (e.ultimaConCuotas) estado = viejas ? 'viejas' : 'al_dia';
      else if (e.ultimaRespuesta) estado = 'sin_mercado';
      else estado = 'sin_consultar';
      return {
        sport: e.sport,
        estado,
        causa: e.causa,
        ultimaConCuotas: e.ultimaConCuotas,
        ultimaRespuesta: e.ultimaRespuesta,
        ultimoIntento: e.ultimoIntento,
        proximoReintento: e.resultado === 'error_transitorio' ? e.proximoReintento : null,
        masAntigua: e.masAntigua,
        viejas,
        viejasTrasHoras,
      };
    });
}
