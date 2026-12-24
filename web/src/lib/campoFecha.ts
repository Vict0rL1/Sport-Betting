// Cuándo vale lo escrito en un campo de fecha (24-dic), sin React para probarlo.

/** Un año menor es uno a medio teclear: el 2026 pasa por 0002, 0020 y 0202. */
export const ANIO_MINIMO = 2000;

/** ¿Es una fecha entera, de las que se pueden aplicar sin esperar a que se salga del campo? */
export function fechaCompleta(valor: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) && Number(valor.slice(0, 4)) >= ANIO_MINIMO;
}

/**
 * Al salir del campo o pulsar Intro: una fecha entera se aplica y un campo vaciado quita el filtro.
 * Lo demás —un año de dos cifras, o trozos sin rellenar, que el navegador da como '' con
 * `aMedias`— no se aplica ni se adivina.
 */
export function valeAlConfirmar(valor: string, aMedias: boolean): boolean {
  return fechaCompleta(valor) || (valor === '' && !aMedias);
}
