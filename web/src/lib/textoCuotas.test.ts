// El texto del estado de las cuotas y el aviso de «llegaron cuotas nuevas» (investigación del 6-dic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { es } from '../i18n/es.ts';
import { en } from '../i18n/en.ts';
import { textoCuotas, haceTexto } from './textoCuotas.ts';
import { _aplicarParaTest, alRenovarCuotas, type CuotasDeporte, type EstadoGlobal } from './estadoCuotas.ts';

type Catalogo = Record<string, string>;
const traductor = (cat: Catalogo) => (clave: string, vars: Record<string, string | number> = {}) =>
  (cat[clave] ?? `«${clave}»`).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
const t = traductor(es as unknown as Catalogo) as Parameters<typeof textoCuotas>[1];
const hora = () => '14:32';

const hace = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const base = (o: Partial<CuotasDeporte>): CuotasDeporte => ({
  sport: 'football', estado: 'al_dia', causa: null, ultimaConCuotas: null, ultimaRespuesta: null, ultimoIntento: null, proximoReintento: null, masAntigua: null, viejas: false, viejasTrasHoras: 6, ...o,
});

test('cada estado dice lo suyo, con la hora de las últimas cuotas reales', () => {
  assert.match(textoCuotas(base({ estado: 'al_dia', ultimaConCuotas: hace(0.2) }), t, hora).texto, /^Cuotas reales de hace 12 min\.$/);
  assert.equal(textoCuotas(base({ estado: 'al_dia', ultimaConCuotas: hace(0.2) }), t, hora).nivel, 'ok');
  const viejas = textoCuotas(base({ estado: 'viejas', ultimaConCuotas: hace(26), viejas: true }), t, hora);
  assert.match(viejas.texto, /viejas.*hace 26 h.*No son los actuales/);
  assert.equal(viejas.nivel, 'aviso');
  assert.match(textoCuotas(base({ estado: 'sin_mercado', ultimaRespuesta: hace(0.1) }), t, hora).texto, /Sin mercado.*No es un fallo\. Consultado hace 6 min\./);
  assert.match(textoCuotas(base({ estado: 'frenado', causa: 'ritmo', ultimaConCuotas: hace(30), viejas: true }), t, hora).texto, /no gastar el plan.*al abrir la app.*Las que ves son de hace 30 h: viejas/);
  assert.match(textoCuotas(base({ estado: 'frenado', causa: 'tope_uso' }), t, hora).texto, /^Tope de actualizaciones al abrir la app/, 'el tope de «al abrir» no se arregla abriendo la app');
  assert.match(textoCuotas(base({ estado: 'frenado', causa: 'reserva' }), t, hora).texto, /^Quedan pocos créditos/);
  const err = textoCuotas(base({ estado: 'error', causa: 'sin_red', proximoReintento: hace(-0.05), ultimaConCuotas: hace(1) }), t, hora);
  assert.match(err.texto, /falló \(sin conexión\)\. Se reintenta sola a las 14:32\. Últimas cuotas reales: hace 1 h\./);
  assert.equal(err.nivel, 'error');
  assert.match(textoCuotas(base({ estado: 'error', causa: 'clave_invalida' }), t, hora).texto, /la clave no es válida.*próximo ciclo/);
  assert.match(textoCuotas(base({ estado: 'error', causa: 'algo_raro' }), t, hora).texto, /error desconocido/, 'una causa desconocida no enseña el código crudo');
  assert.match(textoCuotas(base({ estado: 'sin_clave' }), t, hora).texto, /demostración, no cuotas reales/);
});

test('lo viejo se cuenta por el precio más viejo a la vista, no por la última liga que contestó (quant-reviewer, 6-dic)', () => {
  const r = textoCuotas(base({ estado: 'viejas', ultimaConCuotas: hace(0.1), masAntigua: hace(10), viejas: true }), t, hora);
  assert.match(r.texto, /hay precios de hace 10 h/);
});

test('NUNCA viejas como actuales: actualizando con cuotas viejas lo dice', () => {
  const r = textoCuotas(base({ estado: 'actualizando', ultimaConCuotas: hace(25), viejas: true }), t, hora);
  assert.match(r.texto, /^Actualizando cuotas… Mientras, las que ves son de hace 25 h: viejas, no son las actuales\.$/);
  const fresca = textoCuotas(base({ estado: 'actualizando', ultimaConCuotas: hace(2) }), t, hora);
  assert.doesNotMatch(fresca.texto, /viejas/);
});

test('las claves de cuotas existen en los dos idiomas, con los mismos huecos', () => {
  const claves = Object.keys(es).filter((k) => k.startsWith('cuotas.') || k === 'estado.cuotasTitulo');
  assert.ok(claves.length >= 30);
  for (const k of claves) {
    const a = (es as unknown as Catalogo)[k];
    const b = (en as unknown as Catalogo)[k];
    assert.ok(b, `falta en inglés: ${k}`);
    const huecos = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    assert.equal(huecos(a), huecos(b), `huecos distintos en ${k}`);
  }
  const tEn = traductor(en as unknown as Catalogo) as typeof t;
  assert.match(textoCuotas(base({ estado: 'viejas', ultimaConCuotas: hace(26), viejas: true }), tEn, hora).texto, /^Stale odds: some prices are from 26 h ago/);
  assert.equal(haceTexto(tEn, null), 'never');
});

test('llegan cuotas nuevas de un deporte → solo su pestaña vuelve a leer', () => {
  const estado = (cuotas: CuotasDeporte[]): EstadoGlobal => ({
    generado: new Date().toISOString(),
    cuotas: { modo: 'real', clave: true, restantes: 1, plan: 1, ultimaConsulta: null, error: null },
    cuotasDeportes: cuotas,
    deportes: [],
    resultados: { ultima: null, estado: null },
    copia: { ultima: null },
    errores24h: 0,
    trabajosConError: 0,
  });
  const avisos: string[] = [];
  const quitarF = alRenovarCuotas('football', () => avisos.push('football'));
  const quitarN = alRenovarCuotas('nhl', () => avisos.push('nhl'));
  // Una sola hora para la NHL: calculada dos veces, unos milisegundos la hacían «renovada» (quant-reviewer).
  const nhl = hace(1);
  _aplicarParaTest(estado([base({ sport: 'football', estado: 'actualizando', ultimaConCuotas: hace(25) }), base({ sport: 'nhl', ultimaConCuotas: nhl })]));
  assert.deepEqual(avisos, [], 'la primera lectura no es una renovación');
  _aplicarParaTest(estado([base({ sport: 'football', estado: 'al_dia', ultimaConCuotas: hace(0) }), base({ sport: 'nhl', ultimaConCuotas: nhl })]));
  assert.deepEqual(avisos, ['football']);
  quitarF();
  quitarN();
  _aplicarParaTest(null);
});

test('ui-tester: actualizando con precios viejos a la vista es un problema para la píldora (no «al día»)', async () => {
  const { cuotasConProblemas } = await import('./textoCuotas.ts');
  assert.equal(cuotasConProblemas([base({ estado: 'actualizando', ultimaConCuotas: hace(25), viejas: true })]), true);
  assert.equal(cuotasConProblemas([base({ estado: 'actualizando', ultimaConCuotas: hace(1) })]), false);
  assert.equal(cuotasConProblemas([base({ estado: 'al_dia', ultimaConCuotas: hace(0.1) }), base({ sport: 'nhl', estado: 'error' })]), true);
  assert.equal(cuotasConProblemas([base({ estado: 'sin_mercado', ultimaRespuesta: hace(0.1) })]), false);
});

test('ui-tester: un estado «al día» guardado por el service worker sin red envejece solo en el navegador', async () => {
  const { cuotasConProblemas } = await import('./textoCuotas.ts');
  const cacheado = base({ estado: 'al_dia', ultimaConCuotas: hace(30), viejas: false });
  const r = textoCuotas(cacheado, t, hora);
  assert.match(r.texto, /^Cuotas viejas: hay precios de hace 30 h/);
  assert.equal(r.nivel, 'aviso');
  assert.equal(cuotasConProblemas([cacheado]), true);
});

test('fuera de las pestañas (Destacados, Mi selección, Partidos): qué deportes tienen cuotas que no son actuales', async () => {
  const { deportesConProblemas } = await import('./textoCuotas.ts');
  assert.deepEqual(
    deportesConProblemas([
      base({ sport: 'football', estado: 'viejas', ultimaConCuotas: hace(26), viejas: true }),
      base({ sport: 'nhl', estado: 'al_dia', ultimaConCuotas: hace(0.2) }),
      base({ sport: 'nfl', estado: 'actualizando', ultimaConCuotas: hace(25), viejas: true }),
      base({ sport: 'ufc', estado: 'sin_clave' }),
      base({ sport: 'basketball', estado: 'al_dia', ultimaConCuotas: hace(30) }), // «al día» de la caché sin red
    ]),
    ['football', 'nfl', 'basketball'],
  );
});
