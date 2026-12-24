// Números en pantalla, con Intl y en el idioma activo (D5 de la revisión del 8 de octubre).
//
// Antes cada componente hacía `(p * 100).toFixed(1) + '%'`: punto decimal en español, el «%»
// pegado (o separado por un espacio normal que se parte de línea), y el banco de papel con un
// «$» que nadie eligió. Aquí vive una sola forma de escribirlos. El idioma lo fija el proveedor
// de i18n al pintar (`fijarIdiomaFormato`), así que los ~180 sitios que llaman a `pct` no
// necesitan recibirlo.
//
// Sin React a propósito: los tests de la web cargan este módulo tal cual.

export type IdiomaFormato = 'es' | 'en';

let activo: IdiomaFormato = 'es';

/** El idioma con el que formatean `pct`, `num` y `pp`. Lo llama el proveedor de i18n. */
export function fijarIdiomaFormato(i: IdiomaFormato): void {
  activo = i;
}

export const localeFormato = (i: IdiomaFormato = activo) => (i === 'en' ? 'en-GB' : 'es-ES');

const cache = new Map<string, Intl.NumberFormat>();
function nf(i: IdiomaFormato, estilo: 'percent' | 'decimal', d: number): Intl.NumberFormat {
  const k = `${i}|${estilo}|${d}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.NumberFormat(localeFormato(i), { style: estilo, minimumFractionDigits: d, maximumFractionDigits: d });
    cache.set(k, f);
  }
  return f;
}

/** Una probabilidad (0–1) como porcentaje: «52,3 %» (espacio duro) en español, «52.3%» en inglés. */
export function pct(p: number, d = 1, i: IdiomaFormato = activo): string {
  return nf(i, 'percent', d).format(p).replace('-', '−');
}

/** Un número con `d` decimales y la coma o el punto del idioma. */
export function num(x: number, d = 2, i: IdiomaFormato = activo): string {
  return nf(i, 'decimal', d).format(x).replace('-', '−');
}

/**
 * Un número tal cual llega (una media de goles, un rating, un factor), con los decimales que trae
 * —a lo sumo 4: lo demás es ruido de coma flotante— y la coma o el punto del idioma. Sin separador
 * de miles: un año o un Elo no lo llevan. Lo usan `t()` y las filas de comparación (G5b).
 */
export function cifra(x: number, i: IdiomaFormato = activo): string {
  if (!Number.isFinite(x)) return String(x);
  const decimales = Number.isInteger(x) ? 0 : Math.min(4, String(x).split('.')[1]?.length ?? 0);
  return new Intl.NumberFormat(localeFormato(i), { maximumFractionDigits: decimales, useGrouping: false }).format(x).replace('-', '−');
}

/**
 * Las líneas decimales de un nombre de selección, en el idioma: «Over 2.5» → «Over 2,5». Los
 * nombres son también claves (tasas base, Mi selección), así que se escriben así al PINTARLOS y no
 * en los datos (G5b).
 */
export function lineasEnIdioma(s: string, i: IdiomaFormato = activo): string {
  return s.replace(/\d+\.\d+/g, (m) => cifra(Number(m), i));
}

/**
 * Un valor que YA está en puntos porcentuales (0–100), con el «%» del idioma: «56,8 %» (espacio duro)
 * en español, «56.8%» en inglés; lo mismo que `pct` con la fracción. La pasada final de ui-tester
 * vio «56.8 %» en inglés: varios componentes pegaban « %» a mano.
 */
export function porCiento(x: number, d = 1, i: IdiomaFormato = activo): string {
  return `${num(x, d, i)}${i === 'en' ? '%' : '\u00a0%'}`;
}

/** Puntos porcentuales con signo: «+2,4 pp». */
export function pp(x: number, d = 1, i: IdiomaFormato = activo): string {
  return `${x > 0 ? '+' : x < 0 ? '−' : ''}${num(Math.abs(x), d, i)} pp`;
}

/**
 * La diferencia modelo − mercado (0–1) en puntos porcentuales. Por debajo de media décima redondea
 * a cero y se escribe sin signo, en el idioma: «0,0 pp» o «0.0 pp» (la pasada final de ui-tester
 * vio «0,0 pp» fijo en inglés). Sin mercado, «—».
 */
export function diferenciaPp(edge: number | null, i: IdiomaFormato = activo): string {
  if (edge == null) return '—';
  return Math.abs(edge) < 0.005 ? `${num(0, 1, i)} pp` : pp(edge * 100, 1, i);
}

/**
 * Dinero del banco de papel o del registro: con Intl y SIN símbolo. El proyecto no inventa
 * moneda (ver lib/bets.ts: los mismos números valen para euros, pesos o unidades).
 */
export function dinero(n: number, i: IdiomaFormato = activo): string {
  return num(n, 2, i);
}
