// De qué partido salieron los datos del formulario de apuestas, y cuáles siguen valiendo cuando se cambia algo a
// mano. Antes cada campo lo miraba por su cuenta, y una apuesta podía guardarse con la clave, la hora, la
// probabilidad o la estimación de otro partido, o de la otra selección, sin decirlo (24-dic).

/** La apuesta que se edita, el borrador o el partido elegido de la lista. */
export interface Origen {
  sport: string;
  event: string;
  matchKey: string | null;
  /** La hora que se puso sola en el campo, como la escribe el campo; '' si no se puso ninguna. */
  hora: string;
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

export function loQueVale(o: Origen | null, p: Probabilidades | null, f: LoEscrito) {
  const suyo = o != null && f.sport === o.sport && f.event === o.event;
  // Sin clave no hay partido del que soltarse: corregir el nombre de una apuesta escrita a mano no le quita nada.
  const vale = o == null || suyo || (o.matchKey == null && f.sport === o.sport);
  const prob = vale && p != null && f.selection === p.selection && f.market === p.mercado ? p : null;
  return {
    /** ¿Sigue siendo su partido? Si no, tampoco valen su liga ni su estimación. */
    vale,
    matchKey: suyo ? o.matchKey : null,
    model: prob?.model ?? null,
    market: prob?.market ?? null,
    hora: !vale && f.commence_time === o.hora ? '' : f.commence_time,
    horaDeLaLista: suyo ? o.horaDeLaLista : null,
  };
}
