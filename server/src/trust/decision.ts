// BET / NO BET, la confianza y el contrafactual, con las reglas de verdad.
//
// ===========================================================================
// NO ES «PROBABILIDAD < 60 % = ABSTENERSE»
// ===========================================================================
// La probabilidad sola no dice nada de si fiarse de ella. Lo que decide es si la ventaja
// que se ve SOBREVIVE a lo que no se sabe:
//
//   1. Ventaja mínima de la política (DEFAULT_CONFIG.minEdge), la misma puerta 1 de
//      staking/policy.ts.
//   2. Que siga habiendo ventaja con la probabilidad bajada en su incertidumbre (±1σ):
//      si la ventaja es menor que el error del propio número, no es una ventaja.
//   3. Que la ventaja no desaparezca en más de la mitad de las simulaciones (ruido de
//      rating + supuestos en su rango): por encima, es más probable que no esté.
//   4. Datos: calidad ≥ 60/100, ningún aviso OOD grave.
//   5. Estabilidad no BAJA; desacuerdo ALTO solo si ningún componente niega la ventaja.
//   6. Mercado: calidad no BAJA (proxy) y precio observado en las últimas 6 h.
//   7. Que la predicción con la que se apuesta (la registrada) no esté desfasada de la
//      actual más de su incertidumbre.
//
// Las demás señales no abstienen: recortan el importe (nunca lo suben), y cada recorte
// queda escrito con su motivo. Los umbrales son elecciones de diseño, a la vista, no
// parámetros ajustados con datos — y menos con el holdout.

import { bestSelection } from '../staking/policy.ts';
import { politica } from '../staking/policyStore.ts';
import type { EventoConfianza } from './types.ts';
import type { Incertidumbre, Estabilidad, Desacuerdo } from './perturbation.ts';
import type { CalidadDatos } from './dataQuality.ts';
import type { CalidadMercado } from './market.ts';
import { EXPLICACIONES, dec, exacto, explica, frases, int, porc, sinTexto, txt, type Explicacion, type ExplicacionConTexto, type ParamExp } from '../explicaciones/index.ts';

/**
 * Trozos que llegan de los adaptadores (fuera de distribución, componentes, avisos de calidad) como un
 * parámetro: con sus códigos si todos los traen (la misma frase en español, en tu idioma en la web), y si
 * no, el texto tal cual.
 */
function trozos(xs: readonly { texto: string; explicacion?: Explicacion | null }[], sep: 'pyc' | 'coma'): ParamExp {
  return xs.length && xs.every((x) => x.explicacion)
    ? frases(xs.map((x) => ({ ...(x.explicacion as Explicacion), texto: x.texto })), sep)
    : txt(xs.map((x) => x.texto).join(sep === 'pyc' ? '; ' : ', '));
}

export const ABSTENCION = {
  calidadDatosMin: 60,
  desapareceMax: 0.5,
  precioViejoHoras: 6,
  /**
   * Freno por fuente de resultados atrasada (auditoría del 17 de octubre): horas tras el inicio a
   * partir de las que un partido sin resultado cuenta como prueba (monitoring/vencidas.ts). 0 lo
   * apaga.
   */
  archivoAtrasadoHoras: 48,
};

/**
 * Las horas del freno según la política vigente. Una política guardada antes de que existiera la
 * clave NO frena (0): la regla empieza con la primera versión que la dice, y así cada apuesta lleva
 * la versión de política que la aplicó (revisión quant del 20 de octubre, F8). Con la política sin
 * versionar, las constantes de fábrica (48).
 */
export const horasArchivoAtrasado = (): number => politica().abstencion.archivoAtrasadoHoras ?? 0;

/** Recortes del importe por señal. Multiplican; nunca suben de 1. */
export const RECORTES = {
  estabilidadMedia: 0.5,
  desacuerdoMedio: 0.75,
  desacuerdoAlto: 0.5,
  oodLeve: 0.5,
  dispersionAlta: 0.75,
  deriva: 0.5,
};

/**
 * Familias de motivo de abstención, para agruparlos (doctor, informes). Los textos llevan
 * números («calidad de datos 42/100») y contados tal cual nunca se repiten.
 *
 * `tuberia`: el motivo no habla del partido sino de que algo no estaba al día (cuotas sin
 * refrescar, evaluación anterior a las cuotas). Una abstención así es un fallo de
 * operación, no una decisión del modelo, y se diagnostica distinto.
 *
 * Incluye las del banco (paper/bankroll.ts → juicioDeConfianza). Un test fija que todo
 * texto que generan las reglas cae en alguna familia: un texto nuevo sin familia saldría
 * como «otro» y el diagnóstico dejaría de verlo.
 */
export const FAMILIAS_MOTIVO: { familia: string; re: RegExp; tuberia: boolean }[] = [
  { familia: 'sin ventaja mínima', re: /por debajo del mínimo de la política/, tuberia: false },
  { familia: 'no sobrevive a la incertidumbre', re: /no sobrevive a la incertidumbre/, tuberia: false },
  { familia: 'desaparece en la sensibilidad', re: /desaparece en el \d+ % de las simulaciones/, tuberia: false },
  { familia: 'calidad de datos', re: /^calidad de datos \d+\/100/, tuberia: false },
  { familia: 'fuera de distribución', re: /^fuera de distribución/, tuberia: false },
  { familia: 'predicción inestable', re: /^predicción inestable/, tuberia: false },
  { familia: 'componentes en contra', re: /^componentes en contra/, tuberia: false },
  { familia: 'mercado de calidad baja', re: /^mercado de calidad baja/, tuberia: false },
  { familia: 'predicción desfasada', re: /está desfasada de la actual/, tuberia: false },
  { familia: 'sin mercado', re: /^(partido de demostración|sin cuotas para este partido)/, tuberia: false },
  { familia: 'recorte a cero', re: /^el recorte de confianza deja el importe en cero/, tuberia: false },
  { familia: 'precio viejo', re: /^precio de hace \d+ h/, tuberia: true },
  { familia: 'archivo atrasado', re: /^archivo de resultados atrasado/, tuberia: true },
  { familia: 'sin evaluación', re: /^sin evaluación de confianza registrada/, tuberia: true },
  { familia: 'evaluación anterior a las cuotas', re: /evaluación de confianza es anterior a las cuotas/, tuberia: true },
  { familia: 'evaluación con otra cuota', re: /evaluación de confianza se hizo con otra selección o con otra cuota/, tuberia: true },
];

export function familiaDeMotivo(texto: string): { familia: string; tuberia: boolean } {
  const limpio = texto.replace(/^abstención:\s*/, '');
  const f = FAMILIAS_MOTIVO.find((x) => x.re.test(limpio));
  return f ? { familia: f.familia, tuberia: f.tuberia } : { familia: 'otro', tuberia: false };
}

export interface Senal {
  ok: boolean;
  texto: string;
  /** La misma frase como código (propuesta 3 del 30-nov); null si viene de fuera sin código todavía. */
  explicacion?: Explicacion | null;
}

export interface Confianza {
  nivel: 'ALTA' | 'MEDIA' | 'BAJA';
  porQue: Senal[];
  criterio: string;
  criterioExplicacion?: Explicacion;
}

export interface Decision {
  decision: 'BET' | 'NO BET' | 'SIN MERCADO';
  seleccion: { indice: number; nombre: string; p: number; cuota: number; edge: number } | null;
  /** Por qué NO, o las salvedades si es BET. */
  razones: string[];
  /** Las mismas razones como códigos, en el mismo orden (propuesta 3 del 30-nov). No se guardan. */
  razonesExplicadas?: (Explicacion | null)[];
  /** Multiplicador del importe de la política (≤ 1) y cada recorte. */
  factorStake: number;
  recortes: { texto: string; factor: number; explicacion?: Explicacion }[];
  /** «Deja de cumplir si…» (BET) o «haría falta…» (NO BET). Calculado con las reglas de arriba. */
  contrafactual: string[];
  contrafactualExplicado?: (Explicacion | null)[];
  /** Fracción de simulaciones en que la ventaja desaparece. */
  desaparece: number | null;
}

export interface Contexto {
  evento: EventoConfianza;
  calidad: CalidadDatos;
  incertidumbre: Incertidumbre;
  estabilidad: Estabilidad;
  desacuerdo: Desacuerdo;
  mercado: CalidadMercado;
  /** Fracción de simulaciones sin ventaja, por selección (la calcula quien llama). */
  desapareceDe: (seleccion: number, cuota: number) => number;
  /** La probabilidad registrada con la que se apostaría, si difiere de la actual. */
  pRegistrada?: number[] | null;
  /** ¿El deporte muestra deriva reciente en vivo? */
  deriva?: string | null;
  /** Si la fuente de resultados de la competición va atrasada, el motivo (monitoring/vencidas.ts). */
  archivoAtrasado?: string | null;
  now?: Date;
}


export function confianza(c: Omit<Contexto, 'desapareceDe'>): Confianza {
  const s: Senal[] = [];
  // La frase sale del catálogo (la misma de siempre) y lleva su código para escribirse en tu idioma.
  const senal = (ok: boolean, e: ExplicacionConTexto): Senal => ({ ok, texto: e.texto, explicacion: sinTexto(e) });
  // Un nivel que el catálogo no tuviera sale tal cual: explica() lanzaría y el partido se quedaría sin evaluación.
  const nivel = (n: string) => (`confianza.nivel.${n}` in EXPLICACIONES ? frases([explica(`confianza.nivel.${n}` as never)], 'coma') : txt(n));
  const u = c.incertidumbre;
  s.push(
    u.sesgoCalibracionPp == null
      ? senal(false, explica('confianza.senal.sinCalibracion'))
      : Math.abs(u.sesgoCalibracionPp) <= 2
        ? senal(true, explica('confianza.senal.calibrado', { sesgo: exacto(u.sesgoCalibracionPp), n: txt(String(u.nTramo)) }))
        : senal(false, explica('confianza.senal.descalibrado', { sesgo: exacto(u.sesgoCalibracionPp), n: txt(String(u.nTramo)) })),
  );
  s.push(senal(u.ruidoRatingPp <= 4, explica(u.ruidoRatingPp <= 4 ? 'confianza.senal.ruidoBajo' : 'confianza.senal.ruidoAlto', { pp: exacto(u.ruidoRatingPp) })));
  s.push(senal(c.calidad.puntuacion >= 80, explica(c.calidad.puntuacion >= 80 ? 'confianza.senal.calidadAlta' : 'confianza.senal.calidad', { p: int(c.calidad.puntuacion) })));
  s.push(c.estabilidad.nivel === 'ALTA' ? senal(true, explica('confianza.senal.estable')) : senal(false, explica('confianza.senal.estabilidad', { nivel: nivel(c.estabilidad.nivel), pp: exacto(c.estabilidad.anchoPp) })));
  if (c.desacuerdo.nivel !== 'SIN COMPONENTES') {
    s.push(c.desacuerdo.nivel === 'BAJO' ? senal(true, explica('confianza.senal.componentesCoinciden')) : senal(false, explica('confianza.senal.desacuerdo', { nivel: nivel(c.desacuerdo.nivel), pp: exacto(c.desacuerdo.rangoPp) })));
  }
  if (c.evento.ood.length) for (const o of c.evento.ood) s.push({ ok: false, texto: o.texto, explicacion: o.explicacion ?? null });
  else s.push(senal(true, explica('confianza.senal.sinOod')));
  if (c.mercado.calidad !== 'SIN DATOS') {
    s.push(c.mercado.dispersion === 'ALTA' ? senal(false, explica('confianza.senal.casasDiscrepan')) : senal(true, explica('confianza.senal.mercado', { calidad: frases([explica(`confianza.calidadMercado.${c.mercado.calidad}` as never)], 'coma'), n: int(c.mercado.casas) })));
  }
  const malas = s.filter((x) => !x.ok).length;
  const grave = c.evento.ood.some((o) => o.grave) || c.estabilidad.nivel === 'BAJA' || c.calidad.puntuacion < politica().abstencion.calidadDatosMin;
  return {
    nivel: grave || malas >= 3 ? 'BAJA' : malas === 0 ? 'ALTA' : 'MEDIA',
    porQue: s,
    criterio: explica('confianza.criterio').texto,
    criterioExplicacion: { codigo: 'confianza.criterio', params: {} },
  };
}

export function decidir(c: Contexto): Decision {
  const e = c.evento;
  const now = c.now ?? new Date();
  const minEdge = politica().staking.minEdge;
  const base: Decision = { decision: 'SIN MERCADO', seleccion: null, razones: [], factorStake: 0, recortes: [], contrafactual: [], desaparece: null };
  if (e.demo || !e.odds || e.odds.length !== e.probs.length) {
    const r = explica(e.demo ? 'confianza.razon.demo' : 'confianza.razon.sinCuotas');
    return { ...base, razones: [r.texto], razonesExplicadas: [sinTexto(r)], contrafactualExplicado: [] };
  }
  const opciones = e.probs.map((p, i) => ({ indice: i, p, odds: (e.odds as number[])[i] }));
  const elegida = bestSelection(opciones, politica().staking) ?? opciones[0];
  const { indice, p, odds } = elegida;
  const edge = p * odds - 1;
  const u = c.incertidumbre.totalPp / 100;
  const seleccion = { indice, nombre: e.outcomes[indice], p, cuota: odds, edge };
  const razones: string[] = [];
  const razonesExplicadas: (Explicacion | null)[] = [];
  const falta: string[] = [];
  const faltaExplicada: (Explicacion | null)[] = [];
  // Cada frase sale del catálogo, la misma que se guarda, con su código al lado.
  const razon = (e: ExplicacionConTexto) => {
    razones.push(e.texto);
    razonesExplicadas.push(sinTexto(e));
  };
  const hace = (e: ExplicacionConTexto) => {
    falta.push(e.texto);
    faltaExplicada.push(sinTexto(e));
  };

  if (edge < minEdge) {
    razon(explica('confianza.razon.sinVentaja', { ventaja: porc(edge), minimo: porc(minEdge) }));
    hace(explica('confianza.falta.cuotaOProb', { cuota: dec((1 + minEdge) / p, 2), hoy: dec(odds, 2), p: porc((1 + minEdge) / odds) }));
  }
  const edgeBajo = (p - u) * odds - 1;
  if (edge >= minEdge && edgeBajo < 0) {
    razon(explica('confianza.razon.incertidumbre', { p: porc(p - u), pp: dec(u * 100, 1) }));
    hace(explica('confianza.falta.incertidumbre', { cuota: dec(1 / (p - u), 2), pp: dec((p - 1 / odds) * 100, 1) }));
  }
  const desaparece = edge >= minEdge ? c.desapareceDe(indice, odds) : null;
  if (desaparece != null && desaparece > politica().abstencion.desapareceMax) {
    razon(explica('confianza.razon.desaparece', { n: int(desaparece * 100) }));
    // Con String() y no con el formato de cifras: la frase guardada siempre lo escribió así.
    hace(explica('confianza.falta.desaparece', { max: txt(String(politica().abstencion.desapareceMax * 100)), hoy: int(desaparece * 100) }));
  }
  if (c.calidad.puntuacion < politica().abstencion.calidadDatosMin) {
    razon(explica('confianza.razon.calidad', { p: int(c.calidad.puntuacion), min: txt(String(politica().abstencion.calidadDatosMin)) }));
    hace(explica('confianza.falta.calidad', { min: txt(String(politica().abstencion.calidadDatosMin)), avisos: trozos(c.calidad.items.filter((i) => i.estado === 'aviso'), 'pyc') }));
  }
  for (const o of e.ood.filter((x) => x.grave)) razon(explica('confianza.razon.ood', { texto: trozos([o], 'coma') }));
  if (c.estabilidad.nivel === 'BAJA') {
    razon(explica('confianza.razon.inestable', { p10: porc(c.estabilidad.p10), p90: porc(c.estabilidad.p90) }));
    hace(explica('confianza.falta.estabilidad', { pp: exacto(c.estabilidad.anchoPp) }));
  }
  if (c.desacuerdo.nivel === 'ALTO') {
    const niega = e.componentes.filter((k) => k.probs[indice] * odds - 1 < 0);
    if (niega.length) razon(explica('confianza.razon.componentes', { nombres: trozos(niega.map((k) => ({ texto: k.nombre, explicacion: k.nombreExplicacion })), 'coma') }));
  }
  if (c.mercado.calidad === 'BAJA') razon(explica('confianza.razon.mercadoBaja', { motivos: txt(c.mercado.motivos.join('; ')) }));
  if (e.oddsAt) {
    const h = (now.getTime() - Date.parse(e.oddsAt)) / 3_600_000;
    if (h > politica().abstencion.precioViejoHoras) {
      razon(explica('confianza.razon.precioViejo', { h: txt(h.toFixed(0)), max: txt(String(politica().abstencion.precioViejoHoras)) }));
      hace(explica('confianza.falta.precio'));
    }
  }
  // Con partidos ya jugados que la fuente de esta competición no tiene, sus ratings no saben lo que
  // pasó en ellos y la apuesta no se podría liquidar con esa fuente (auditoría del 17 de octubre).
  // La política lo apaga con abstencion.archivoAtrasadoHoras = 0: entonces assess.ts no lo calcula.
  if (c.archivoAtrasado) {
    razon(explica('confianza.razon.archivo', { motivo: txt(c.archivoAtrasado) }));
    hace(explica('confianza.falta.archivo'));
  }
  if (c.pRegistrada && Math.abs(c.pRegistrada[indice] - p) > Math.max(u, 0.01)) {
    razon(explica('confianza.razon.desfasada', { p: porc(c.pRegistrada[indice]), actual: porc(p) }));
  }

  // Recortes del importe.
  const recortes: Decision['recortes'] = [];
  const recorte = (e: ExplicacionConTexto, factor: number) => recortes.push({ texto: e.texto, factor, explicacion: sinTexto(e) });
  if (c.estabilidad.nivel === 'MEDIA') recorte(explica('confianza.recorte.estabilidadMedia'), politica().recortes.estabilidadMedia);
  if (c.desacuerdo.nivel === 'MEDIO') recorte(explica('confianza.recorte.desacuerdoMedio'), politica().recortes.desacuerdoMedio);
  if (c.desacuerdo.nivel === 'ALTO') recorte(explica('confianza.recorte.desacuerdoAlto'), politica().recortes.desacuerdoAlto);
  if (e.ood.some((o) => !o.grave)) recorte(explica('confianza.recorte.oodLeve'), politica().recortes.oodLeve);
  if (c.mercado.dispersion === 'ALTA') recorte(explica('confianza.recorte.dispersion'), politica().recortes.dispersionAlta);
  if (c.deriva) recorte(explica('confianza.recorte.deriva', { deriva: txt(c.deriva) }), politica().recortes.deriva);
  const factor = recortes.reduce((a, r) => a * r.factor, 1);

  if (razones.length) {
    const ninguna = explica('confianza.falta.ninguna');
    return {
      decision: 'NO BET',
      seleccion,
      razones,
      razonesExplicadas,
      factorStake: 0,
      recortes,
      contrafactual: falta.length ? falta : [ninguna.texto],
      contrafactualExplicado: falta.length ? faltaExplicada : [sinTexto(ninguna)],
      desaparece,
    };
  }
  // BET: qué tendría que cambiar para dejar de cumplir.
  const cuotaMin = Math.max((1 + minEdge) / p, 1 / (p - u));
  const pMin = Math.max((1 + minEdge) / odds, 1 / odds + u);
  // Las salvedades: el recorte, con su factor tal cual (String: la frase guardada siempre lo escribió así).
  const salvedades = recortes.map((r) => explica('confianza.razon.importe', { factor: txt(String(r.factor)), recorte: r.explicacion ? frases([{ ...r.explicacion, texto: r.texto }], 'coma') : txt(r.texto) }));
  const deja = [
    explica('confianza.si.cuota', { cuota: dec(cuotaMin, 2), hoy: dec(odds, 2) }),
    explica('confianza.si.prob', { p: porc(pMin), hoy: porc(p) }),
    explica('confianza.si.incertidumbre', { pp: dec((p - 1 / odds) * 100, 1), hoy: dec(u * 100, 1) }),
    explica('confianza.si.desaparece', { max: txt(String(politica().abstencion.desapareceMax * 100)), hoy: int((desaparece ?? 0) * 100) }),
    explica('confianza.si.calidad', { min: txt(String(politica().abstencion.calidadDatosMin)), hoy: int(c.calidad.puntuacion) }),
    explica('confianza.si.estabilidad'),
  ];
  return {
    decision: 'BET',
    seleccion,
    razones: salvedades.map((x) => x.texto),
    razonesExplicadas: salvedades.map(sinTexto),
    factorStake: factor,
    recortes,
    contrafactual: deja.map((x) => x.texto),
    contrafactualExplicado: deja.map(sinTexto),
    desaparece,
  };
}
