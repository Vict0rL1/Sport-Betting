// Propuesta 3 del 30-nov, primera parte: las razones, lo que haría falta y las señales del motor de
// confianza llegan con código. Las muestras (confianza.muestras.json) son salidas REALES del motor
// (el arnés de comparación sobre la base de pruebas): en español, la web escribe exactamente la frase
// que el servidor guarda; en inglés, nada en español salvo los trozos que aún llegan como texto
// (parámetros `txt`: fuera de distribución, componentes, avisos de calidad; segunda parte).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { es } from './es';
import { en } from './en';
import { explica, exacto, frases, int } from '../../../server/src/explicaciones/index.ts';
import { escribir } from '../lib/explicacion.ts';
import { fijarIdiomaFormato } from '../lib/formato.ts';
import type { Explicacion } from '../lib/explicacion.ts';

const tDe = (cat: Record<string, string>) => (clave: string, vars: Record<string, string | number> = {}) => {
  let s = cat[clave];
  s = s.replace(/\{(\w+)\|([^|}]*)\|([^}]*)\}/g, (todo, k: string, uno: string, varios: string) => (k in vars ? (Number(vars[k]) === 1 ? uno : varios) : todo));
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
};
const ESPANOL = /(?<![\p{L}])(los|las|del|para|según|también|está|aún|sobre|hasta|porque|pero|muy|partidos?|gana|sin|cuotas?|precio|ventaja|calidad|datos|probabilidad|cae|sube|baja|hoy|mínimo|incertidumbre|ninguna|regla|desaparece|simulaciones|componentes|apuesta|pierde|importe|estabilidad)(?![\p{L}])/iu;
const muestras = JSON.parse(fs.readFileSync(new URL('./confianza.muestras.json', import.meta.url), 'utf8')) as { e: Explicacion; texto: string }[];
/** La misma explicación con los parámetros de texto vacíos: lo que aún no tiene código no cuenta aquí. */
const sinTexto = (e: Explicacion): Explicacion => ({ ...e, params: Object.fromEntries(Object.entries(e.params).map(([k, v]) => [k, (v as { t: string }).t === 'txt' ? { t: 'txt', v: '' } : v])) as never });

test('en español, exactamente la frase del servidor (la que se guarda); en inglés, en inglés', () => {
  assert.ok(muestras.length >= 20, `${muestras.length} muestras`);
  for (const { e, texto } of muestras) {
    fijarIdiomaFormato('es');
    assert.equal(escribir(tDe(es) as never, 'es', e, '¿?'), texto, e.codigo);
    fijarIdiomaFormato('en');
    const ingles = escribir(tDe(en) as never, 'en', sinTexto(e), '¿?');
    assert.notEqual(ingles, '¿?', e.codigo);
    assert.equal(ingles.match(ESPANOL)?.[0] ?? null, null, `${e.codigo}: «${ingles}»`);
  }
  fijarIdiomaFormato('es');
});

test('las señales con su nivel anidado: «estabilidad MEDIA» en español, «stability MEDIUM» en inglés', () => {
  const e = explica('confianza.senal.estabilidad', { nivel: frases([explica('confianza.nivel.MEDIA')], 'coma'), pp: exacto(9.2) });
  fijarIdiomaFormato('es');
  assert.equal(escribir(tDe(es) as never, 'es', e, '¿?'), 'estabilidad MEDIA (P10–P90: 9,2 pp)');
  assert.equal(e.texto, 'estabilidad MEDIA (P10–P90: 9,2 pp)');
  fijarIdiomaFormato('en');
  assert.equal(escribir(tDe(en) as never, 'en', e, '¿?'), 'stability MEDIUM (P10–P90: 9.2 pp)');
  const m = explica('confianza.senal.mercado', { calidad: frases([explica('confianza.calidadMercado.ALTA')], 'coma'), n: int(7) });
  assert.equal(m.texto, 'mercado alta (7 casas)', 'la frase de siempre, también con su minúscula');
  assert.equal(escribir(tDe(en) as never, 'en', m, '¿?'), 'high-quality market (7 bookmakers)');
  fijarIdiomaFormato('es');
});
