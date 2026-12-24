// De qué partido salieron los datos del formulario de apuestas, y cuáles siguen valiendo cuando se cambia algo a
// mano. Antes cada campo lo miraba por su cuenta, y una apuesta podía guardarse con la clave, la hora, la
// probabilidad o la estimación de otro partido, o de la otra selección, sin decirlo (24-dic).

/** La apuesta que se edita, el borrador o el partido elegido de la lista. */
export interface Origen {
  sport: string;
  event: string;
  matchKey: string | null;
  /** La del partido de la lista (instante): se guarda si el campo está vacío. */
  horaDeLaLista: string | null;
}

/** Las probabilidades son de una selección en un mercado, no del partido. */
export interface Probabilidades {
  model: number | null;
  market: number | null;
  selection: string;
  mercado: string;
}

export interface LoEscrito {
  sport: string;
  event: string;
  market: string;
  selection: string;
  commence_time: string;
}

/** El servidor recorta los espacios de los lados: uno de más no es otro partido. */
const igual = (a: string, b: string): boolean => a.trim() === b.trim();

/** `horaEscrita`: la hora del campo la puso la persona, no el partido; se queda aunque el partido cambie. */
export function loQueVale(o: Origen | null, p: Probabilidades | null, f: LoEscrito, horaEscrita = false) {
  const suyo = o != null && f.sport === o.sport && igual(f.event, o.event);
  // Sin clave no hay partido del que soltarse: corregir una apuesta escrita a mano no le quita nada.
  const vale = o == null || suyo || o.matchKey == null;
  const prob = vale && p != null && igual(f.selection, p.selection) && f.market === p.mercado ? p : null;
  return {
    /** ¿Sigue siendo su partido? Si no, tampoco valen su liga ni su estimación. */
    vale,
    matchKey: suyo ? o.matchKey : null,
    model: prob?.model ?? null,
    market: prob?.market ?? null,
    hora: vale || horaEscrita ? f.commence_time : '',
    horaDeLaLista: suyo ? o.horaDeLaLista : null,
  };
}
