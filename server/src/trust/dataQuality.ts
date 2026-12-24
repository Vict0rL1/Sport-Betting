// La calidad de datos de UNA predicción: una lista, no una nota opaca.
//
// Cada elemento dice qué se comprobó, cómo salió y cuántos puntos vale. La puntuación es
// puntos obtenidos / puntos posibles × 100, y los elementos DESCONOCIDOS (la app no tiene
// esa fuente: lesiones de la NBA, el tiempo en la NFL, el bullpen…) se listan pero no
// cuentan: penalizarlos bajaría todos los partidos por igual y no distinguiría ninguno.
// Se dicen igual, para que nadie crea que se miraron.
//
// Los pesos los fija cada deporte en trust/adapters.ts y están elegidos a mano según lo
// que el propio proyecto ha medido que mueve la fiabilidad (sobre todo, cuántos partidos
// hay detrás de cada rating). No están ajustados a datos.

import type { ItemDato } from './types.ts';
import { explica, int, sinTexto, txt, type Explicacion, type ExplicacionConTexto } from '../explicaciones/index.ts';

// La frase, del catálogo con su código (propuesta 3 del 30-nov); un texto suelto sigue valiendo.
const pieza = (t: string | ExplicacionConTexto) => (typeof t === 'string' ? { texto: t } : { texto: t.texto, explicacion: sinTexto(t) });
export const ok = (t: string | ExplicacionConTexto, max: number): ItemDato => ({ estado: 'ok', ...pieza(t), max, puntos: max });
export const aviso = (t: string | ExplicacionConTexto, max: number, puntos = 0): ItemDato => ({ estado: 'aviso', ...pieza(t), max, puntos });
export const desconocido = (t: string | ExplicacionConTexto): ItemDato => ({ estado: 'desconocido', ...pieza(t), max: 0, puntos: 0 });

/** Un dato graduado: completo por encima de `lleno`, la mitad entre `medio` y `lleno`. */
export function graduado(valor: number, medio: number, lleno: number, max: number, texto: (v: number) => string | ExplicacionConTexto): ItemDato {
  if (valor >= lleno) return ok(texto(valor), max);
  if (valor >= medio) return aviso(texto(valor), max, max / 2);
  return aviso(texto(valor), max);
}

/** Frescura de las cuotas (común a los cinco). */
export function cuotasRecientes(oddsAt: string | null, demo: boolean, now = new Date()): ItemDato {
  // Sin precio real (demo o ningún mercado) el dato es DESCONOCIDO, no malo: la falta de
  // cuotas no dice nada de la calidad de los datos del MODELO, y contarla rebajaba la
  // confianza de cualquier partido sin mercado (Fase 5.9). La decisión ya lo dice: SIN MERCADO.
  if (demo) return desconocido(explica('confianza.dato.cuotasDemo'));
  if (!oddsAt) return desconocido(explica('confianza.dato.sinCuotas'));
  const h = (now.getTime() - Date.parse(oddsAt)) / 3_600_000;
  return h <= 6
    ? ok(h < 1 ? explica('confianza.dato.cuotasRecientesMin', { min: int(h * 60) }) : explica('confianza.dato.cuotasRecientesH', { h: txt(h.toFixed(1)) }), 15)
    : aviso(explica('confianza.dato.cuotasViejas', { h: txt(h.toFixed(0)) }), 15);
}

/**
 * El archivo de resultados de la competición, al día. `limiteDias`: una liga de fútbol para trece días en cada
 * fecha de selecciones y hasta cuatro semanas en invierno sin que falte nada (revisión quant, 24-dic).
 */
export function archivoAlDia(fechaDatos: string | null, now = new Date(), limiteDias = 10): ItemDato {
  if (!fechaDatos) return aviso(explica('confianza.dato.archivoDesconocido'), 10);
  const d = (now.getTime() - Date.parse(fechaDatos)) / 86_400_000;
  return d <= limiteDias
    ? ok(explica('confianza.dato.archivoAlDia', { fecha: txt(fechaDatos.slice(0, 10)) }), 10)
    : aviso(explica('confianza.dato.archivoViejo', { fecha: txt(fechaDatos.slice(0, 10)), dias: int(d) }), 10);
}

export interface CalidadDatos {
  puntuacion: number;
  items: ItemDato[];
  explicacion: string;
  /** La misma frase como código. */
  explicacionCodigo?: Explicacion;
}

export function puntuar(items: ItemDato[]): CalidadDatos {
  const posibles = items.reduce((a, i) => a + i.max, 0);
  const obtenidos = items.reduce((a, i) => a + i.puntos, 0);
  const desconocidos = items.filter((i) => i.estado === 'desconocido').length;
  return {
    puntuacion: posibles ? Math.round((obtenidos / posibles) * 100) : 0,
    items,
    ...(() => {
      const e = desconocidos
        ? explica('confianza.datos.puntosConDesconocidos', { obtenidos: txt(obtenidos.toFixed(0)), posibles: txt(String(posibles)), n: int(desconocidos) })
        : explica('confianza.datos.puntos', { obtenidos: txt(obtenidos.toFixed(0)), posibles: txt(String(posibles)) });
      return { explicacion: e.texto, explicacionCodigo: sinTexto(e) };
    })(),
  };
}
