import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

interface Borrador {
  borrador: string;
  setBorrador: (v: string) => void;
  /** Lo lleva a la URL ya. */
  enviar: (v: string) => void;
  /** Lo lleva cuando pasen `ms` sin otro envío. */
  enviarTras: (v: string, ms: number) => void;
  /** Olvida el envío que estuviera esperando. */
  parar: () => void;
}

/**
 * Un campo cuyo valor vive en la URL, con lo que se escribe en local (24-dic). Con `value` puesto
 * directamente de la URL, React repone el texto viejo mientras llega el cambio (el router navega en
 * una transición): el cursor se iba al final, se perdían letras y una fecha a medias se borraba sola.
 *
 * Se apunta lo que manda este campo. Así su propio eco no toca lo que se sigue escribiendo, y un
 * cambio de fuera («atrás», una vista guardada, quitar el filtro) sí se copia al campo.
 */
export function useBorrador(valor: string, aplicar: (v: string) => void, alCambiarFuera?: (v: string) => void): Borrador {
  const { key } = useLocation();
  const [borrador, setBorrador] = useState(valor);
  const enviado = useRef(valor);
  const espera = useRef<number | undefined>(undefined);
  const parar = () => window.clearTimeout(espera.current);
  // El `aplicar` y la entrada del historial del último render pintado: `aplicar` parte de la URL de
  // su render, y uno viejo desharía el filtro que se haya tocado entretanto.
  const pintado = useRef({ aplicar, key });
  useLayoutEffect(() => {
    pintado.current = { aplicar, key };
  });
  // Con `key`: escribir y quitar el filtro antes de que se pinte deja `valor` igual que estaba.
  useLayoutEffect(() => {
    if (valor === enviado.current) return;
    parar();
    enviado.current = valor;
    setBorrador(valor);
    alCambiarFuera?.(valor);
  }, [valor, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => parar, []);
  const enviar = (v: string) => {
    parar();
    if (v === enviado.current) return;
    enviado.current = v;
    pintado.current.aplicar(v);
  };
  const enviarTras = (v: string, ms: number) => {
    parar();
    espera.current = window.setTimeout(() => {
      // Con otra navegación a medias (se tocó un filtro o un partido), escribir ahora la desharía: se
      // espera a que se pinte. Si era a otra página, este campo desaparece y con él la espera.
      const enElNavegador = (window.history.state as { key?: string } | null)?.key ?? 'default';
      if (enElNavegador !== pintado.current.key) enviarTras(v, 50);
      else enviar(v);
    }, ms);
  };
  return { borrador, setBorrador, enviar, enviarTras, parar };
}
