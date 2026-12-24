import { test } from 'node:test';
import assert from 'node:assert/strict';
import './../test/setup.ts';

const {
  comprobarConfiguracion,
  interpretarApi,
  comprobarDeportes,
  comprobarBaseDeDatos,
  comprobarFrescura,
  comprobarServidor,
  comprobarAlmacenamiento,
  comprobarAperturaBase,
  comprobarVencidas,
  comprobarNombresSinEquipo,
  nombresSinEquipo,
  conReinicio,
  resultado,
  enmascarar,
} = await import('./checks.ts');
const { outcomeError, outcomeOk, OddsApiError } = await import('../oddsApi.ts');

const CLAVE = '0123456789abcdef0123456789abcdef';
const base = {
  envPath: '/proyecto/.env',
  envExiste: true,
  envCrudo: `ODDS_API_KEY=${CLAVE}\n`,
  otrosEnv: [] as string[],
  valoresFichero: { ODDS_API_KEY: CLAVE } as Record<string, string>,
  valoresProceso: { ODDS_API_KEY: CLAVE } as Record<string, string | undefined>,
  clave: { value: CLAVE, name: 'ODDS_API_KEY' as string | null },
  regiones: 'eu',
  zonaHoraria: 'Europe/Madrid',
  offsetMin: 120,
};
const niveles = (hs: { nivel: string }[]) => hs.map((x) => x.nivel);
const buscar = <T extends { texto: string }>(hs: T[], re: RegExp): T | undefined => hs.find((x) => re.test(x.texto));

test('configuración correcta: sin errores, y la clave nunca se imprime entera', () => {
  const hs = comprobarConfiguracion(base);
  assert.ok(!niveles(hs).includes('error'));
  assert.ok(buscar(hs, /API key detectada/));
  assert.ok(!JSON.stringify(hs).includes(CLAVE), 'la clave completa no puede aparecer en la salida');
  assert.equal(enmascarar(CLAVE), '••••cdef');
});

test('sin clave: error con la acción exacta', () => {
  const hs = comprobarConfiguracion({ ...base, envCrudo: '', valoresFichero: {}, valoresProceso: {}, clave: { value: '', name: null } });
  const e = buscar(hs, /ODDS_API_KEY no encontrada/);
  assert.equal(e?.nivel, 'error');
  // El camino que no se rompe: `npm run clave` (una sola línea, sin eco, comprobada).
  assert.match(e!.accion![0]!, /^npm run clave/);
});

test('el alias THE_ODDS_API_KEY se reconoce y se dice de dónde salió', () => {
  const hs = comprobarConfiguracion({
    ...base,
    envCrudo: `THE_ODDS_API_KEY=${CLAVE}\n`,
    valoresFichero: { THE_ODDS_API_KEY: CLAVE },
    valoresProceso: { THE_ODDS_API_KEY: CLAVE },
    clave: { value: CLAVE, name: 'THE_ODDS_API_KEY' },
  });
  assert.match(buscar(hs, /API key detectada/)!.texto, /THE_ODDS_API_KEY/);
});

// TEST NEGATIVO: el caso invisible. La terminal tiene la variable con otro valor y
// dotenv no la pisa, así que la app usa la de la terminal.
test('la terminal con OTRA clave pisa al .env: se detecta como error', () => {
  const hs = comprobarConfiguracion({ ...base, valoresProceso: { ODDS_API_KEY: '' } });
  const e = buscar(hs, /La terminal tiene ODDS_API_KEY/);
  assert.equal(e?.nivel, 'error');
  assert.match(e!.accion!.join(' '), /unset ODDS_API_KEY/);
});

test('clave sin nombre delante, comillas y saltos de Windows', () => {
  assert.ok(buscar(comprobarConfiguracion({ ...base, envCrudo: `${CLAVE}\n`, clave: { value: '', name: null } }), /sin `ODDS_API_KEY=` delante/));
  assert.ok(buscar(comprobarConfiguracion({ ...base, envCrudo: `ODDS_API_KEY="${CLAVE}"\n` }), /entre comillas/));
  assert.equal(buscar(comprobarConfiguracion({ ...base, envCrudo: `ODDS_API_KEY=${CLAVE}\r\n` }), /Windows/)?.nivel, 'error');
});

test('región inválida es un error (la API respondería 422)', () => {
  assert.equal(buscar(comprobarConfiguracion({ ...base, regiones: 'europe' }), /ODDS_REGIONS/)?.nivel, 'error');
  assert.equal(buscar(comprobarConfiguracion({ ...base, regiones: 'eu,uk' }), /Regiones/)?.nivel, 'ok');
});

// ---------------------------------------------------------------------------
const listadoOk = {
  status: 200, cuerpo: '', restantes: 463, usados: 37, ms: 120, errorRed: null,
  deportes: [{ key: 'basketball_nba', active: true }, { key: 'baseball_mlb', active: false }],
};
const apiBase = { hayClave: true, sinRed: false, listado: listadoOk, plan: 500, ritmo: { ok: true } as const, gastoPorCiclo: 5, minutosEntreCiclos: 720, intervaloFijado: false, recomendado: 720, alUsar: { minutos: 60, topeDia: 30, gastadoHoy: 0 } };

test('API sana: clave válida, responde, créditos y presupuesto', () => {
  const hs = interpretarApi(apiBase);
  assert.deepEqual(niveles(hs).filter((n) => n !== 'info'), ['ok', 'ok', 'ok', 'ok']);
  assert.ok(buscar(hs, /Créditos restantes: 463/));
  assert.ok(buscar(hs, /~10\/día/));
});

test('401 de clave y 401 de créditos son errores distintos con acciones distintas', () => {
  const clave = interpretarApi({ ...apiBase, listado: { ...listadoOk, status: 401, cuerpo: '{"error_code":"INVALID_KEY"}' } });
  const creditos = interpretarApi({ ...apiBase, listado: { ...listadoOk, status: 401, cuerpo: '{"error_code":"OUT_OF_USAGE_CREDITS"}' } });
  assert.match(clave[0].accion![0], /no es válida/);
  assert.match(creditos[0].accion![0], /sin créditos/);
});

test('sin red y créditos agotados', () => {
  assert.equal(interpretarApi({ ...apiBase, listado: { ...listadoOk, status: null, errorRed: 'ENOTFOUND' } })[0].nivel, 'error');
  assert.equal(buscar(interpretarApi({ ...apiBase, listado: { ...listadoOk, restantes: 0 } }), /Créditos restantes/)?.nivel, 'error');
});

test('el freno de ritmo se enseña como advertencia: frena el FONDO, y abrir la app las pide igual (6-dic)', () => {
  const hs = interpretarApi({ ...apiBase, ritmo: { ok: false, reason: 'vas por delante' } });
  const f = buscar(hs, /freno de ritmo/)!;
  assert.equal(f.nivel, 'aviso');
  assert.match(f.texto, /FONDO/);
  assert.match(f.accion![0], /abre la app/);
  assert.ok(f.detalle!.some((d) => /al abrir la app/i.test(d)));
});

test('AUTO_REFRESH_MINUTES fijado por encima de lo que permite el plan: aviso con la línea que quitar (6-dic)', () => {
  const fijado = buscar(interpretarApi({ ...apiBase, plan: 20000, intervaloFijado: true, minutosEntreCiclos: 720, recomendado: 104 }), /AUTO_REFRESH_MINUTES/)!;
  assert.equal(fijado.nivel, 'aviso');
  assert.match(fijado.texto, /720/);
  assert.match(fijado.accion!.join(' '), /quita la línea AUTO_REFRESH_MINUTES/);
  assert.equal(buscar(interpretarApi({ ...apiBase, intervaloFijado: true, minutosEntreCiclos: 60, recomendado: 104 }), /AUTO_REFRESH_MINUTES/)?.nivel, 'info');
  assert.equal(buscar(interpretarApi(apiBase), /AUTO_REFRESH_MINUTES/), undefined, 'sin fijar, nada que decir');
});

test('al usar la app: umbral y tope diario a la vista; apagado se dice', () => {
  assert.match(buscar(interpretarApi(apiBase), /Al abrir la app/)!.texto, /más de 60 min.*30 créditos al día.*hoy 0/);
  assert.match(buscar(interpretarApi({ ...apiBase, alUsar: { minutos: 0, topeDia: 30, gastadoHoy: 0 } }), /Al abrir la app/)!.texto, /apagado/);
});

// ---------------------------------------------------------------------------
test('deportes: con cuotas, parcial, sin partidos y con fallo', () => {
  const ok = (key: string, n: number, cp: number) =>
    ({ ...outcomeOk(key, { events: [], credits: 1, fetchedAt: 'x', malformed: 0 }), eventos: n, conPrecio: cp, casas: cp ? 4 : 0 });
  const hs = comprobarDeportes(
    [
      { nombre: 'NBA', claves: ['basketball_nba'], ultimas: [ok('basketball_nba', 8, 8)] },
      { nombre: 'Tenis', claves: ['basketball_nba'], ultimas: [ok('basketball_nba', 19, 6)] },
      { nombre: 'MLB', claves: ['baseball_mlb'], ultimas: [] },
      { nombre: 'NFL', claves: ['basketball_nba'], ultimas: [outcomeError('basketball_nba', new OddsApiError('sin_creditos', 'créditos agotados', 401))] },
    ],
    listadoOk.deportes,
  );
  assert.match(hs[0].texto, /8 eventos \/ 8 con cuotas/);
  assert.equal(hs[0].nivel, 'ok');
  assert.equal(hs[1].nivel, 'aviso');
  assert.match(hs[1].detalle!.join(), /13 evento\(s\) sin ninguna casa/);
  assert.match(hs[2].texto, /ninguna competición en juego/);
  assert.equal(hs[3].nivel, 'error');
  assert.match(hs[3].accion!.join(), /sin créditos/);
});

test('base de datos: totales, demo y sin cuotas', () => {
  const hs = comprobarBaseDeDatos('/x.db', true, [
    { nombre: 'Fútbol', total: 47, reales: 41, demo: 0, sinCuotas: 6 },
    { nombre: 'NFL', total: 12, reales: 12, demo: 0, sinCuotas: 0 },
  ], true);
  assert.ok(buscar(hs, /59 próximos eventos/));
  assert.ok(buscar(hs, /53 con cuotas reales/));
  assert.equal(buscar(hs, /6 sin cuotas/)?.nivel, 'aviso');
  // Sin clave, un calendario sin precio (la NFL y la NHL sin cuotas) es lo esperado: información.
  const sinClave = comprobarBaseDeDatos('/x.db', true, [{ nombre: 'NHL', total: 209, reales: 0, demo: 0, sinCuotas: 209 }], false);
  assert.equal(buscar(sinClave, /209 sin cuotas/)?.nivel, 'info');
  assert.equal(comprobarBaseDeDatos('/x.db', false, [], true)[0].nivel, 'error');
});

test('frescura: cuotas de más de 6 h avisan; solo demo no da ✓', () => {
  const ahora = new Date('2026-10-01T12:00:00Z');
  const viejas = comprobarFrescura([{ nombre: 'NBA', ultimoRefresco: '2026-10-01T11:56:00Z', precioMasNuevo: '2026-10-01T02:00:00Z' }], ahora, true);
  assert.match(viejas[0].texto, /hace 4 min/);
  assert.equal(buscar(viejas, /puede que ya no valgan/)?.nivel, 'aviso');
  const demo = comprobarFrescura([{ nombre: 'NBA', ultimoRefresco: '2026-10-01T11:56:00Z', precioMasNuevo: null }], ahora, true);
  assert.equal(demo[0].nivel, 'aviso');
});

test('con la app en segundo plano, los consejos no dicen `npm run dev` (se niega) sino `npm run go` (24-dic)', () => {
  const hallazgos = [
    ...comprobarConfiguracion({ ...base, envCrudo: '', valoresFichero: {}, valoresProceso: {}, clave: { value: '', name: null } }),
    ...comprobarServidor({ puertoApi: 7374, puertoWeb: 7373, api: { ok: false, error: 'no está arrancado' }, web: null, hoy: null }),
  ];
  const lineas = (hs: { accion?: string[] }[]) => hs.flatMap((x) => x.accion ?? []);
  assert.ok(lineas(hallazgos).filter((l) => l.includes('npm run dev')).length >= 2, 'sin él, como siempre');
  assert.deepEqual(conReinicio(hallazgos, 'npm run dev'), hallazgos);
  const con = lineas(conReinicio(hallazgos, 'npm run go'));
  assert.deepEqual(con.filter((l) => l.includes('npm run dev')), []);
  assert.ok(con.includes('# y reinicia el servidor: npm run go'));
  // Esa variable se pone en la Terminal, y launchd no la ve: con npm run go no serviría.
  const nuevo = [{ seccion: 'DATOS Y COPIAS' as const, nivel: 'error' as const, texto: 'x', accion: ['Para empezar uno nuevo:  LEDGER_NUEVO=si npm run dev'] }];
  assert.deepEqual(conReinicio(nuevo, 'npm run go'), nuevo);
});

test('servidor: apagado es advertencia con `npm run dev`; encendido cuenta lo visible', () => {
  const apagado = comprobarServidor({ puertoApi: 7374, puertoWeb: 7373, api: { ok: false, error: 'no está arrancado' }, web: null, hoy: null });
  assert.equal(apagado[0].nivel, 'aviso');
  assert.deepEqual(apagado[0].accion, ['npm run dev']);
  const encendido = comprobarServidor({ puertoApi: 7374, puertoWeb: 7373, api: { ok: true }, web: { ok: true }, hoy: { partidos: 20, conPrecio: 15 } });
  assert.ok(buscar(encendido, /20 partidos visibles/));
  assert.ok(buscar(encendido, /15 con cuotas reales en pantalla/));
});

test('resultado: error manda, luego avisos; y la misma acción se dice una vez', () => {
  const r = resultado([
    { seccion: 'DEPORTES', nivel: 'aviso', texto: 'Fútbol', accion: ['npm run odds'] },
    { seccion: 'DEPORTES', nivel: 'aviso', texto: 'NBA', accion: ['npm run odds'] },
  ]);
  assert.equal(r.nivel, 'aviso');
  assert.equal(r.acciones.length, 1);
  assert.match(r.acciones[0].texto, /y 1 más: NBA/);
  assert.equal(resultado([{ seccion: 'BASE DE DATOS', nivel: 'ok', texto: 'x' }]).nivel, 'ok');
  assert.equal(resultado([{ seccion: 'BASE DE DATOS', nivel: 'error', texto: 'x' }]).nivel, 'error');
});

// ---------------------------------------------------------------------------
// CONFIANZA
// ---------------------------------------------------------------------------
const { comprobarConfianza, CICLO_MAX_MIN } = await import('./checks.ts');
const AHORA = new Date('2026-10-06T12:00:00Z');
const minAtras = (m: number) => new Date(AHORA.getTime() - m * 60_000).toISOString();
const estado = (over: Partial<Parameters<typeof comprobarConfianza>[0]> = {}): Parameters<typeof comprobarConfianza>[0] => ({
  ultimoCiclo: minAtras(10),
  conCuotaPorEmpezar: 12,
  sinCongelarTrasCiclo: 0,
  pendientesDeCongelar: 0,
  congeladas: 40,
  evaluaciones24h: { BET: 2, 'NO BET': 8, 'SIN MERCADO': 2 },
  motivos24h: [{ familia: 'sin ventaja mínima', tuberia: false, n: 7 }, { familia: 'calidad de datos', tuberia: false, n: 2 }],
  banco7d: { total: 0, familias: [] },
  alertas24h: { importante: 0, aviso: 0, info: 0 },
  deriva7d: null,
  ...over,
});

test('confianza: ciclo al día y abstenciones por decisión del modelo → sin avisos', () => {
  const hs = comprobarConfianza(estado(), AHORA);
  assert.deepEqual(niveles(hs).filter((n) => n === 'aviso' || n === 'error'), []);
  assert.ok(buscar(hs, /Ciclo pre-partido: último hace 10 min · 12 partido/));
  const r = buscar(hs, /Últimas 24 h: 12 partido\(s\) evaluado\(s\)/)!;
  assert.match(r.detalle![0], /88 % de las NO BET: sin ventaja mínima$/, 'sin la marca de «operación»');
});

test('confianza: ciclo parado con partidos con cuota → aviso y npm run dev; sin partidos, solo informa', () => {
  const parado = comprobarConfianza(estado({ ultimoCiclo: minAtras(CICLO_MAX_MIN + 30) }), AHORA);
  const a = buscar(parado, /Último ciclo pre-partido hace 75 min/)!;
  assert.equal(a.nivel, 'aviso');
  assert.deepEqual(a.accion, ['npm run dev']);
  assert.equal(buscar(comprobarConfianza(estado({ ultimoCiclo: null }), AHORA), /nunca ha corrido/)?.nivel, 'aviso');
  // Sin nada que evaluar, que el ciclo no corra no es un problema.
  const vacio = comprobarConfianza(estado({ ultimoCiclo: minAtras(600), conCuotaPorEmpezar: 0 }), AHORA);
  assert.equal(buscar(vacio, /Ciclo pre-partido/)?.nivel, 'info');
  assert.ok(!niveles(vacio).includes('aviso'));
});

test('confianza: empezado ANTES del último ciclo y sin congelar es un error; después, pendiente', () => {
  const mal = comprobarConfianza(estado({ sinCongelarTrasCiclo: 3 }), AHORA);
  assert.equal(buscar(mal, /3 partido\(s\) empezados antes del último ciclo/)?.nivel, 'error');
  const pendiente = comprobarConfianza(estado({ pendientesDeCongelar: 2 }), AHORA);
  assert.match(buscar(pendiente, /congelada/)!.texto, /2 empezado\(s\) se congelarán en el próximo ciclo/);
  assert.ok(!niveles(pendiente).includes('error'));
});

test('confianza: si la mayoría de abstenciones son de operación (precio viejo), avisa con qué hacer', () => {
  const hs = comprobarConfianza(estado({ motivos24h: [{ familia: 'precio viejo', tuberia: true, n: 6 }, { familia: 'sin ventaja mínima', tuberia: false, n: 2 }] }), AHORA);
  const a = buscar(hs, /75 % de las abstenciones son por «precio viejo»/)!;
  assert.equal(a.nivel, 'aviso');
  assert.equal(a.accion![0], 'npm run odds');
  assert.match(buscar(hs, /Últimas 24 h/)!.detalle![0], /\(operación, no el partido\)/);
});

// TEST NEGATIVO: abstenerse mucho por falta de ventaja es la política funcionando. Si esto
// avisara, el doctor enseñaría a ignorar sus avisos.
test('confianza: el 100 % de NO BET por falta de ventaja NO es un aviso; 3 abstenciones no son un patrón', () => {
  const todo = comprobarConfianza(estado({ evaluaciones24h: { BET: 0, 'NO BET': 30, 'SIN MERCADO': 0 }, motivos24h: [{ familia: 'sin ventaja mínima', tuberia: false, n: 30 }] }), AHORA);
  assert.ok(!niveles(todo).includes('aviso'));
  const pocas = comprobarConfianza(estado({ evaluaciones24h: { BET: 0, 'NO BET': 3, 'SIN MERCADO': 0 }, motivos24h: [{ familia: 'precio viejo', tuberia: true, n: 3 }] }), AHORA);
  assert.ok(!niveles(pocas).includes('aviso'), 'por debajo de MIN_PATRON no se habla de «la mayoría»');
});

test('confianza: el banco descartando por evaluación desfasada es un aviso; por calidad de datos, información', () => {
  const ciego = comprobarConfianza(estado({ banco7d: { total: 6, familias: [{ familia: 'evaluación anterior a las cuotas', tuberia: true, n: 5 }, { familia: 'calidad de datos', tuberia: false, n: 1 }] } }), AHORA);
  const a = buscar(ciego, /El banco descartó 5 de 6 partido/)!;
  assert.equal(a.nivel, 'aviso');
  assert.ok(a.accion!.some((l) => l.startsWith('npm run paper')));
  const prudente = comprobarConfianza(estado({ banco7d: { total: 6, familias: [{ familia: 'calidad de datos', tuberia: false, n: 6 }] } }), AHORA);
  assert.equal(buscar(prudente, /El banco descartó 6 partido/)?.nivel, 'info');
  // Revisión quant: por fuente atrasada no se aconseja arrancar el servidor, sino traer resultados.
  const atrasado = comprobarConfianza(estado({ banco7d: { total: 6, familias: [{ familia: 'archivo atrasado', tuberia: true, n: 6 }] } }), AHORA);
  const b = buscar(atrasado, /El banco descartó 6 de 6 partido/)!;
  assert.ok(b.accion!.some((l) => l.startsWith('npm run update-results')), JSON.stringify(b.accion));
  assert.match(b.detalle!.join(' '), /fuente de resultados no tiene partidos ya jugados/);
});

test('confianza: una deriva reciente se avisa y remite al informe del modelo', () => {
  const hs = comprobarConfianza(estado({ deriva7d: 'tennis: log loss 0.640 en vivo contra 0.610', alertas24h: { importante: 1, aviso: 2, info: 0 } }), AHORA);
  const d = buscar(hs, /Deriva reciente del modelo: tennis/)!;
  assert.equal(d.nivel, 'aviso');
  assert.deepEqual(d.accion, ['npm run model:report']);
  assert.ok(buscar(hs, /Alertas internas \(24 h\): 1 importante/));
});

// ---------------------------------------------------------------------------
// SEGURIDAD
// ---------------------------------------------------------------------------
const { comprobarSeguridad } = await import('./checks.ts');
const seguro = (over: Partial<Parameters<typeof comprobarSeguridad>[0]> = {}): Parameters<typeof comprobarSeguridad>[0] => ({
  produccion: true, modo: 'auto', authActiva: true, passwordLongitud: 24, totp: true, sesionesActivas: 2,
  cabeceras: true, errorLog: true, corsOrigenes: [], envIgnorado: true, hookInstalado: true,
  escaner: { ficheros: 600, hallazgos: [] }, gitleaks: false, errores24h: 0, ...over,
});

test('seguridad: todo en orden → ni avisos ni errores, y el doctor lo dice en positivo', () => {
  const hs = comprobarSeguridad(seguro());
  assert.deepEqual(niveles(hs).filter((n) => n === 'aviso' || n === 'error'), []);
  assert.ok(buscar(hs, /Contraseña activa .*con segundo factor TOTP .*2 sesión/));
  assert.ok(buscar(hs, /CORS cerrado/));
  assert.ok(buscar(hs, /sin secretos/));
  assert.ok(buscar(hs, /Hook de pre-commit activo/));
});

test('seguridad: contraseña corta en producción es error; auth apagada en producción, error; en local, solo informa', () => {
  assert.equal(buscar(comprobarSeguridad(seguro({ passwordLongitud: 5 })), /APP_PASSWORD tiene 5/)?.nivel, 'error');
  assert.equal(buscar(comprobarSeguridad(seguro({ authActiva: false, modo: 'off' })), /apagada en producción/)?.nivel, 'error');
  const local = comprobarSeguridad(seguro({ produccion: false, authActiva: false, modo: 'auto' }));
  assert.equal(buscar(local, /Sin contraseña/)?.nivel, 'info');
  assert.ok(!niveles(local).includes('error'));
});

test('seguridad: un secreto en ficheros rastreados o un .env sin ignorar son errores con qué hacer', () => {
  const sec = comprobarSeguridad(seguro({ escaner: { ficheros: 600, hallazgos: [{ fichero: 'server/src/x.ts', linea: 9, patron: 'The Odds API' }] } }));
  const e = buscar(sec, /1 posible\(s\) secreto/)!;
  assert.equal(e.nivel, 'error');
  assert.match(e.detalle![0], /server\/src\/x\.ts:9/);
  assert.match(e.accion![0], /ROTA la clave/);
  assert.equal(buscar(comprobarSeguridad(seguro({ envIgnorado: false })), /\.env NO está ignorado/)?.nivel, 'error');
  assert.equal(buscar(comprobarSeguridad(seguro({ hookInstalado: false })), /hook de pre-commit .*no está activado/)?.nivel, 'aviso');
  assert.equal(buscar(comprobarSeguridad(seguro({ errores24h: 3 })), /3 error\(es\) de servidor/)?.nivel, 'aviso');
});

// ---- ANALÍTICA E INTERFAZ (Fases 4 y 5) ----
const { comprobarAnalitica } = await import('./checks.ts');

test('comprobarAnalitica: deriva avisa; serie vieja avisa; sin datos solo informa; anulaciones y seguimiento se dicen', () => {
  const ahora = new Date('2026-10-07T10:00:00Z');
  const base = { monitorizacion: [], ultimaSerie: null, predichasConResultado: 0, simulacion: { ultimoDia: null, ligas: 0 }, calendarioPendiente: 0, fiabilidadBacktest: 0, anulaciones: {}, seguidos: 0 };
  const vacio = comprobarAnalitica(base, ahora);
  assert.ok(vacio.every((x) => x.nivel === 'info' || x.nivel === 'ok'), 'sin estado no hay avisos');
  const deriva = comprobarAnalitica({ ...base, monitorizacion: [{ deporte: 'nfl', n: 150, deriva: true, motivos: ['PSI 0,31 > 0,25'] }] }, ahora);
  assert.ok(deriva.some((x) => x.nivel === 'aviso' && /Deriva en nfl: PSI/.test(x.texto)));
  const sinSerie = comprobarAnalitica({ ...base, predichasConResultado: 40 }, ahora);
  assert.ok(sinSerie.some((x) => x.nivel === 'aviso' && /nunca se ha guardado/.test(x.texto)));
  const vieja = comprobarAnalitica({ ...base, ultimaSerie: '2026-09-30', simulacion: { ultimoDia: '2026-09-30', ligas: 3 } }, ahora);
  assert.equal(vieja.filter((x) => x.nivel === 'aviso').length, 2, 'serie y simulación de hace una semana');
  const ui = comprobarAnalitica({ ...base, anulaciones: { 'api.docs': false }, seguidos: 2, calendarioPendiente: 300, fiabilidadBacktest: 5 }, ahora);
  assert.ok(ui.some((x) => /api\.docs/.test(x.texto)));
  // Una anulación guardada para un interruptor de arranque no cuenta: no se dice como si mandara.
  const ignorada = comprobarAnalitica({ ...base, anulaciones: { 'api.docs': false, 'politica.versionada': false } }, ahora);
  assert.ok(!ignorada.some((x) => /mandan sobre/.test(x.texto) && /politica\.versionada/.test(x.texto)), 'no como si mandara');
  // Un aviso, con el valor guardado, lo que manda y cómo quitarla (revisiones quant y security del 3
  // de noviembre): si se vuelve a un código de antes, esa anulación vuelve a mandar.
  const linea = ignorada.find((x) => /politica\.versionada/.test(x.texto) && /no cuenta/.test(x.texto));
  assert.ok(linea, 'se dice que no cuenta');
  assert.equal(linea?.nivel, 'aviso');
  assert.match(linea?.texto ?? '', /politica\.versionada = false/);
  assert.match(linea?.texto ?? '', /manda config\/features\.json/);
  assert.ok(linea?.accion?.some((a) => /\{"on": null\}/.test(a)), 'cómo quitarla');
  // Varias: en plural, cada una con su valor.
  const varias = comprobarAnalitica({ ...base, anulaciones: { 'auth.totp': false, 'politica.versionada': true } }, ahora);
  assert.ok(varias.some((x) => x.texto.startsWith('Anulaciones guardadas que no cuentan: auth.totp = false, politica.versionada = true')));
  assert.ok(!varias.some((x) => /mandan sobre/.test(x.texto)));
  // Ilegible (null): un aviso, no «ninguna anulación» (revisión data-guardian del 3 de noviembre).
  const ilegible = comprobarAnalitica({ ...base, anulaciones: null }, ahora);
  assert.ok(ilegible.some((x) => x.nivel === 'aviso' && /features\.anulaciones no se puede leer/.test(x.texto)));
  assert.ok(ui.some((x) => /Seguimiento: 2/.test(x.texto)));
  assert.ok(ui.some((x) => x.nivel === 'ok' && /300 partidos/.test(x.texto)));
});

// ---- PRODUCTO (Fase 6) ----
test('producto: laboratorio quieto con cuotas reales avisa; sin histórico es información', async () => {
  const { comprobarProducto } = await import('./checks.ts');
  const ahora = new Date('2026-10-07T12:00:00Z');
  const base = { estrategias: { activas: 2, archivadas: 1, apuestas: 0, pendientes: 0, ultimaApuesta: null, laboratorio: true }, historicos: [{ sport: 'nfl', partidos: 0, generado: null }], hayCuotasReales: true };
  const a = comprobarProducto(base, ahora);
  assert.equal(a.find((x) => x.texto.startsWith('Laboratorio'))?.nivel, 'aviso');
  assert.equal(a.find((x) => x.texto.includes('sin histórico'))?.nivel, 'info');
  const b = comprobarProducto({ ...base, estrategias: { ...base.estrategias, apuestas: 3, ultimaApuesta: '2026-10-06T10:00:00Z' }, historicos: [{ sport: 'nfl', partidos: 3780, generado: 'x' }] }, ahora);
  assert.equal(b.find((x) => x.texto.startsWith('Laboratorio'))?.nivel, 'ok');
  assert.match(b.find((x) => x.texto.includes('habría pasado'))!.texto, /nfl 3\.?780 partidos/);
  const c = comprobarProducto({ ...base, hayCuotasReales: false }, ahora);
  assert.equal(c.find((x) => x.texto.startsWith('Laboratorio'))?.nivel, 'ok', 'sin cuotas reales no se puede apostar: no es avería');
});

test('producto: un resumen diario parado avisa; la bandeja cuenta las no leídas', async () => {
  const { comprobarProducto } = await import('./checks.ts');
  const ahora = new Date('2026-10-07T12:00:00Z');
  const base = { estrategias: { activas: 0, archivadas: 0, apuestas: 0, pendientes: 0, ultimaApuesta: null, laboratorio: true }, historicos: [], hayCuotasReales: false };
  const parado = comprobarProducto({ ...base, bandeja: { on: true, total: 5, noLeidas: 2 }, informes: { diarioOn: true, semanalOn: true, ultimoDiario: { periodo: '2026-10-01', creado: '2026-10-01T05:00:00Z' }, ultimoSemanal: null, total: 1, zona: 'Europe/Madrid' } }, ahora);
  assert.equal(parado.find((x) => x.texto.startsWith('Resumen diario'))?.nivel, 'aviso');
  assert.equal(parado.find((x) => x.texto.startsWith('Informe semanal'))?.nivel, 'info');
  assert.match(parado.find((x) => x.texto.startsWith('Bandeja'))!.texto, /2 sin leer/);
  const alDia = comprobarProducto({ ...base, informes: { diarioOn: true, semanalOn: false, ultimoDiario: { periodo: '2026-10-07', creado: '2026-10-07T05:00:00Z' }, ultimoSemanal: null, total: 3, zona: 'UTC' } }, ahora);
  assert.equal(alDia.find((x) => x.texto.startsWith('Resumen diario'))?.nivel, 'ok');
});

test('producto: líneas sin cuotas recientes y archivo son información, nunca avería', async () => {
  const { comprobarProducto } = await import('./checks.ts');
  const base = { estrategias: { activas: 0, archivadas: 0, apuestas: 0, pendientes: 0, ultimaApuesta: null, laboratorio: true }, historicos: [], hayCuotasReales: false };
  const r = comprobarProducto({ ...base, lineas: { on: true, mercados: 0 }, archivo: { on: true, predicciones: 56 } }, new Date());
  assert.equal(r.find((x) => x.texto.startsWith('Comparador'))?.nivel, 'info');
  assert.match(r.find((x) => x.texto.startsWith('Archivo'))!.texto, /56 predicción/);
  assert.equal(comprobarProducto({ ...base, lineas: { on: true, mercados: 4 } }, new Date()).find((x) => x.texto.startsWith('Comparador'))?.nivel, 'ok');
});

// ---- AMPLIACIONES (Fase 8) ----
test('ampliaciones: apagadas son información; encendidas sin lo que necesitan avisan', async () => {
  const { comprobarProducto } = await import('./checks.ts');
  const base = { estrategias: { activas: 0, archivadas: 0, apuestas: 0, pendientes: 0, ultimaApuesta: null, laboratorio: true }, historicos: [], hayCuotasReales: false };
  const apagadas = { telegram: { on: false, token: false, chats: 0, offset: null }, enVivo: false, propsNba: false };
  const a = comprobarProducto({ ...base, ampliaciones: apagadas }, new Date());
  for (const prefijo of ['Asistente por Telegram', 'Tenis en vivo']) assert.equal(a.find((x) => x.texto.startsWith(prefijo))?.nivel, 'info', prefijo);
  assert.ok(!a.some((x) => x.texto.startsWith('Props')), 'los props apagados no dicen nada');

  const sinNada = comprobarProducto({ ...base, ampliaciones: { telegram: { on: true, token: false, chats: 1, offset: null }, enVivo: true, propsNba: true } }, new Date());
  assert.match(sinNada.find((x) => x.texto.startsWith('Asistente'))!.texto, /sin TELEGRAM_BOT_TOKEN/);
  assert.equal(sinNada.find((x) => x.texto.startsWith('Props'))?.nivel, 'aviso');

  const bien = comprobarProducto({ ...base, ampliaciones: { telegram: { on: true, token: true, chats: 2, offset: 501 }, enVivo: true, propsNba: false } }, new Date());
  assert.ok(!bien.some((x) => x.texto.startsWith('NHL')), 'la NHL ya no es una ampliación');
  assert.match(bien.find((x) => x.texto.startsWith('Asistente'))!.texto, /2 chat\(s\).*la 500/);

  // La UFC tampoco: se publicó y va con los demás deportes.
  assert.ok(!bien.some((x) => x.texto.startsWith('UFC')), 'la UFC ya no es una ampliación');
});

// ---- OPERACIÓN (Fase 9) ----
test('operación: temporada de cada deporte, también la que cruza el año', async () => {
  const { diasDeTemporada } = await import('./checks.ts');
  assert.equal(diasDeTemporada('NFL', new Date('2026-10-07T12:00:00Z')), 32);
  assert.equal(diasDeTemporada('NFL', new Date('2027-01-20T12:00:00Z')), 137, 'enero sigue siendo la temporada que empezó en septiembre');
  assert.equal(diasDeTemporada('NFL', new Date('2026-06-01T12:00:00Z')), null);
  assert.equal(diasDeTemporada('NHL', new Date('2026-10-08T12:00:00Z')), 7, 'la NHL juega en octubre');
  assert.notEqual(diasDeTemporada('UFC', new Date('2026-07-15T12:00:00Z')), null, 'la UFC pelea todo el año');
  assert.equal(diasDeTemporada('NHL', new Date('2027-05-15T12:00:00Z')) != null, true, 'y los playoffs de mayo');
  assert.equal(diasDeTemporada('NHL', new Date('2026-08-01T12:00:00Z')), null);
  assert.equal(diasDeTemporada('Baloncesto', new Date('2026-10-07T12:00:00Z')), null, 'la NBA empieza el 20 de octubre');
  assert.equal(diasDeTemporada('Tenis', new Date('2026-12-15T12:00:00Z')), null);
  assert.equal(diasDeTemporada('Curling', new Date()), null);
});

test('operación: resultados atrasados en temporada avisan; fuera de temporada o al empezarla, no', async () => {
  const { comprobarOperacion } = await import('./checks.ts');
  const ahora = new Date('2026-10-07T12:00:00Z');
  const base = {
    registroOn: true,
    trabajos: [],
    canalesOn: true,
    canales: [{ nombre: 'telegram', configurado: false, falta: ['TELEGRAM_BOT_TOKEN'] }],
    envios24h: { ok: 0, fallidos: 0, ultimoError: null },
    interruptores: { total: 50, encendidos: 45, inactivos: [], huerfanas: [] },
    frescura: [
      { deporte: 'Tenis', ultimo: '2026-01-17', partidos: 30_853 },
      { deporte: 'Baloncesto', ultimo: '2026-06-14', partidos: 86_305 },
      { deporte: 'NFL', ultimo: '2026-10-05', partidos: 7_340 },
      { deporte: 'Béisbol', ultimo: null, partidos: 0 },
    ],
  };
  const r = comprobarOperacion(base, ahora);
  const de = (d: string) => r.find((x) => x.texto.startsWith(`${d}:`))!;
  assert.equal(de('Tenis').nivel, 'aviso');
  assert.match(de('Tenis').texto, /hace 263 días/);
  assert.deepEqual(de('Tenis').accion, ['npm run update-data   # si la fuente no contesta, docs/FUENTES.md dice cuál es y por qué']);
  assert.equal(de('Baloncesto').nivel, 'info');
  assert.equal(de('NFL').nivel, 'ok');
  assert.match(de('Béisbol').texto, /ningún resultado/);
  // Diez días después de empezar la NBA, sin partidos nuevos todavía: aún no es avería.
  const nba = comprobarOperacion({ ...base, frescura: [{ deporte: 'Baloncesto', ultimo: '2026-06-14', partidos: 1 }] }, new Date('2026-10-30T12:00:00Z'));
  assert.equal(nba.find((x) => x.texto.startsWith('Baloncesto'))?.nivel, 'ok');
  assert.ok(r.some((x) => x.nivel === 'info' && /--fuentes/.test(x.texto)), 'sin --fuentes, dice cómo comprobarlas');
});

test('operación: trabajos que fallan o se cuelgan, envíos fallidos, anulaciones huérfanas y fuentes caídas', async () => {
  const { comprobarOperacion } = await import('./checks.ts');
  const ahora = new Date('2026-10-07T12:00:00Z');
  const r = comprobarOperacion(
    {
      registroOn: true,
      trabajos: [
        { nombre: 'pre-partido', enabled: true, lastStatus: 'ok', lastRunAt: '2026-10-07T11:50:00Z', lastError: null, cadenciaMin: 15 },
        { nombre: 'resumen-diario', enabled: true, lastStatus: 'error', lastRunAt: '2026-10-07T07:00:00Z', lastError: 'SQLITE_BUSY', cadenciaMin: 60 },
        { nombre: 'clima', enabled: true, lastStatus: 'running', lastRunAt: '2026-10-06T20:00:00Z', lastError: null, cadenciaMin: 180 },
        { nombre: 'cierre-cuotas', enabled: false, lastStatus: null, lastRunAt: null, lastError: null, cadenciaMin: 10 },
      ],
      canalesOn: true,
      canales: [
        { nombre: 'telegram', configurado: true, falta: [] },
        { nombre: 'correo', configurado: false, falta: ['SMTP_HOST'] },
      ],
      envios24h: { ok: 3, fallidos: 2, ultimoError: { canal: 'telegram', error: 'HTTP 401' } },
      interruptores: { total: 50, encendidos: 45, inactivos: [{ nombre: 'asistente.modelo', falta: 'ANTHROPIC_API_KEY' }], huerfanas: ['viejo.interruptor'] },
      frescura: [],
      fuentes: [
        { nombre: 'GitHub', host: 'raw.githubusercontent.com', ok: true, detalle: 'contesta (200)' },
        { nombre: 'ESPN', host: 'site.api.espn.com', ok: false, detalle: 'responde 403: lo bloquea la red de esta máquina o el propio sitio' },
      ],
    },
    ahora,
  );
  assert.match(r.find((x) => x.texto.startsWith('Trabajos programados'))!.texto, /4 registrados, apagados a mano: cierre-cuotas/);
  assert.ok(r.some((x) => x.nivel === 'aviso' && /«resumen-diario».*SQLITE_BUSY/.test(x.texto)));
  assert.ok(r.some((x) => x.nivel === 'aviso' && /«clima».*en marcha/.test(x.texto)));
  assert.ok(!r.some((x) => /«pre-partido»/.test(x.texto)), 'un trabajo sano no ocupa línea propia');
  assert.match(r.find((x) => x.texto.startsWith('Canales'))!.texto, /telegram \(sin configurar: correo\)/);
  assert.ok(r.some((x) => x.nivel === 'aviso' && /2 envío\(s\) fallido\(s\).*HTTP 401/.test(x.texto)));
  assert.ok(r.some((x) => /asistente\.modelo \(ANTHROPIC_API_KEY\)/.test(x.texto)));
  assert.ok(r.some((x) => x.nivel === 'aviso' && /viejo\.interruptor/.test(x.texto)));
  assert.ok(r.some((x) => x.nivel === 'aviso' && /Fuente ESPN.*403/.test(x.texto)));
  assert.ok(!r.some((x) => /Fuente GitHub/.test(x.texto)), 'solo se listan las que no contestan');
});

test('almacenamiento: un tennis.db sin partir junto a la base partida avisa, nunca manda mover ledger.db y compara los dos', () => {
  const e = {
    layout: 'split' as const,
    history: { ruta: '/d/history.db', mb: 10 },
    ledger: { ruta: '/d/ledger.db', mb: 1 },
    preSplit: [],
    legacySinPartir: 'junto' as const,
    legadoFaltan: [
      { tabla: 'bets', faltan: 0 },
      { tabla: 'paper_bets', faltan: 0 },
      { tabla: 'prediction_log', faltan: 0 },
    ] as { tabla: string; faltan: number | null }[],
    migracionesFallidas: [],
    backup: null,
    copiasLocales: 0,
    backupHoras: 24,
    s3: false,
    apuestasRegistradas: 0,
    retencion: null,
    snapshots: 0,
    ejecuciones: [],
    muertas: 0,
  };
  const ahora = new Date('2026-10-12T10:00:00Z');
  const legado = (estado: typeof e) => comprobarAlmacenamiento(estado, ahora).find((x) => /tennis\.db/.test(x.texto));
  const accion = (x: ReturnType<typeof legado>) => (x?.accion ?? []).join(' ');
  // ledger.db ya tiene todo lo de tennis.db (una partición cortada justo antes de apartarlo).
  const todo = legado(e);
  assert.ok(todo, 'el doctor lo dice');
  assert.equal(todo.nivel, 'aviso');
  assert.match(accion(todo), /tennis\.db\.pre-split-/);
  assert.match(accion(todo), /servidor parado/);
  assert.match(accion(todo), /tennis\.db-wal/, 'sus laterales van con él');
  // tennis.db tiene filas que no están en ledger.db: dos libros mayores, no se mueve nada.
  const dos = legado({ ...e, legadoFaltan: [{ tabla: 'bets', faltan: 3 }, { tabla: 'paper_bets', faltan: 0 }, { tabla: 'prediction_log', faltan: 0 }] });
  assert.match(dos!.texto + (dos!.detalle ?? []).join(' '), /3/);
  assert.match(accion(dos), /no muevas nada/i);
  // No se pudo comparar: DESCONOCIDO, y tampoco se mueve nada.
  const nose = legado({ ...e, legadoFaltan: [{ tabla: 'bets', faltan: null }, { tabla: 'paper_bets', faltan: 0 }, { tabla: 'prediction_log', faltan: 0 }] });
  assert.match((nose!.detalle ?? []).join(' '), /DESCONOCIDO/);
  assert.match(accion(nose), /no muevas nada/i);
  for (const x of [todo, dos, nose]) {
    assert.doesNotMatch(accion(x), /aparta[^.]*ledger\.db|db:migrate|LEDGER_NUEVO/, 'nunca mover el libro mayor que está en uso');
  }
  // Sin tennis.db, nada de eso.
  assert.equal(comprobarAlmacenamiento({ ...e, legacySinPartir: null, legadoFaltan: [] }, ahora).some((x) => /tennis\.db/.test(x.texto)), false);
});

test('apertura de la base: sin error, nada; con la negativa de comprobarLibroMayor, un error con sus remedios como acciones', () => {
  assert.deepEqual(comprobarAperturaBase(null), []);
  const mensaje =
    'Falta /d/ledger.db y hay huellas de que aquí hubo un libro mayor (ledger.db.existe): apuestas, registro de predicciones, precios observados.\n' +
    '  No se arranca con uno vacío.\n' +
    '  · Para recuperarlo:  npm run restore   (lista las copias; npm run restore -- <fichero> --confirmar)\n' +
    '  · Para empezar uno nuevo A SABIENDAS:  LEDGER_NUEVO=si npm run dev';
  const [h, ...resto] = comprobarAperturaBase(mensaje);
  assert.equal(resto.length, 0);
  assert.equal(h.seccion, 'DATOS Y COPIAS');
  assert.equal(h.nivel, 'error');
  assert.match(h.texto, /^La base no se abre: Falta \/d\/ledger\.db/);
  assert.deepEqual(h.detalle, ['No se arranca con uno vacío.']);
  assert.deepEqual(h.accion, ['Para recuperarlo:  npm run restore   (lista las copias; npm run restore -- <fichero> --confirmar)', 'Para empezar uno nuevo A SABIENDAS:  LEDGER_NUEVO=si npm run dev']);
  // Las líneas de continuación (el comando bajo «Para partirlo…») van con su acción.
  const partir = comprobarAperturaBase('Falta x\n  · Para partirlo, con el servidor parado:\n      npm run db:migrate -- --partir-legado\n      (aparta history.db)')[0];
  assert.deepEqual(partir.accion, ['Para partirlo, con el servidor parado:', '  npm run db:migrate -- --partir-legado', '  (aparta history.db)']);
});

test('J2: los restos de copias cortadas a medias (.parcial) se dicen, con lo que pesan; sin ellos, nada', () => {
  const base = {
    layout: 'split' as const,
    history: { ruta: '/d/history.db', mb: 10 },
    ledger: { ruta: '/d/ledger.db', mb: 1 },
    preSplit: [],
    legacySinPartir: null,
    legadoFaltan: [],
    migracionesFallidas: [],
    backup: null,
    copiasLocales: 0,
    backupHoras: 24,
    s3: false,
    apuestasRegistradas: 0,
    retencion: null,
    snapshots: 0,
    ejecuciones: [],
    muertas: 0,
    parciales: [] as { fichero: string; mb: number; minutos: number }[],
  };
  const ahora = new Date('2026-10-16T10:00:00Z');
  assert.equal(comprobarAlmacenamiento(base, ahora).some((x) => /a medias/.test(x.texto)), false);
  const conRestos = comprobarAlmacenamiento(
    {
      ...base,
      parciales: [
        { fichero: 'ledger-2026-10-15T03-00-00.db.123-ab.parcial', mb: 52, minutos: 600 },
        { fichero: 'ledger-2026-10-15T03-00-00.db.123-ab.parcial-journal', mb: 0.1, minutos: 600 },
        // Una copia que se está escribiendo ahora mismo: borrarla la haría fallar.
        { fichero: 'ledger-2026-10-16T09-59-00.db.456-cd.parcial', mb: 30, minutos: 1 },
      ],
    },
    ahora,
  ).find((x) => /a medias/.test(x.texto));
  assert.ok(conRestos);
  assert.equal(conRestos.nivel, 'info');
  assert.match(conRestos.texto, /2 restos/);
  assert.match(conRestos.texto, /52/);
  assert.ok((conRestos.detalle ?? []).some((d) => d.includes('.parcial-journal')));
  assert.equal((conRestos.detalle ?? []).some((d) => d.includes('456-cd')), false, 'la que se está escribiendo no se lista');
});

test('almacenamiento: la última copia restaurada de prueba (auditoría del 17 de octubre, punto 1)', () => {
  const ahora = new Date('2026-10-12T10:00:00Z');
  const base = {
    layout: 'split' as const,
    history: { ruta: '/d/history.db', mb: 10 },
    ledger: { ruta: '/d/ledger.db', mb: 1 },
    preSplit: [],
    legacySinPartir: null,
    legadoFaltan: [],
    migracionesFallidas: [],
    backup: { cuando: '2026-10-12T09:00:00Z', fichero: '/d/backups/ledger-a.db', existe: true },
    copiasLocales: 1,
    backupHoras: 24,
    s3: true,
    apuestasRegistradas: 3,
    retencion: null,
    snapshots: 0,
    ejecuciones: [],
    muertas: 0,
  };
  const de = (verificacion: unknown) => comprobarAlmacenamiento({ ...base, verificacion } as never, ahora).find((x) => /de prueba|se restaura igual|se apartó/.test(x.texto));
  assert.equal(de(null)?.nivel, 'aviso', 'sin restauración de prueba');
  assert.equal(de({ cuando: '2026-10-11T09:00:00Z', fichero: '/d/backups/ledger-vieja.db', tablas: 30, filas: 900, diferencias: [] })?.nivel, 'aviso', 'la de prueba era de otra copia');
  const mala = de({ cuando: '2026-10-12T09:00:00Z', fichero: '/d/backups/ledger-a.db', tablas: 30, filas: 900, diferencias: [{ tabla: 'prediction_log', a: 900, b: 767, contenidoDistinto: false }] });
  assert.equal(mala?.nivel, 'error');
  assert.match((mala?.accion ?? []).join(' '), /restore -- --verificar/);
  const apartada = de({ cuando: '2026-10-12T09:30:00Z', fichero: '/d/backups/ledger-b.db.sin-verificar', tablas: 0, filas: 0, diferencias: [], error: 'ENOSPC' });
  assert.equal(apartada?.nivel, 'error', 'la última comprobación falló después de la última copia buena');
  assert.match(apartada!.texto, /no se pudo restaurar de prueba \(ENOSPC\) y se apartó/);
  // Revisión data-guardian: si la PRIMERA copia de todas no pasa el simulacro, no es «nunca se ha hecho».
  const primera = comprobarAlmacenamiento({ ...base, backup: null, verificacion: { cuando: '2026-10-12T09:30:00Z', fichero: '/d/backups/ledger-a.db.sin-verificar', tablas: 0, filas: 0, diferencias: [], error: 'ENOSPC' } } as never, ahora);
  assert.equal(primera.find((x) => /Nunca se ha hecho/.test(x.texto)), undefined);
  assert.equal(primera.find((x) => /No hay ninguna copia buena/.test(x.texto))?.nivel, 'error');
  const buena = de({ cuando: '2026-10-12T09:00:00Z', fichero: '/d/backups/ledger-a.db', tablas: 30, filas: 900, diferencias: [] });
  assert.equal(buena?.nivel, 'ok');
  assert.match(buena!.texto, /30 tablas y 900 filas/);
});

test('vencidas: lo que lleva más de 48 h sin resultado, por competición y con su causa (auditoría del 17 de octubre, punto 3)', () => {
  const vacio = { ahora: '2026-10-20T12:00:00Z', horasGracia: 48, competiciones: [], apuestas: [], total: { predicciones: 0, apuestas: 0 } };
  const ok = comprobarVencidas(vacio);
  assert.deepEqual(ok.map((x) => x.nivel), ['ok']);
  const hs = comprobarVencidas({
    ...vacio,
    competiciones: [
      { sport: 'tennis', competicion: 'atp', ultimoResultado: '2026-01-17', vencidas: 120, fuenteAtrasada: 118, sinEmparejar: 2, sinHora: 0, masAntigua: '2026-01-20T10:00:00Z', diasConPrueba: 30 },
      { sport: 'nhl', competicion: 'nhl', ultimoResultado: '2026-10-18', vencidas: 1, fuenteAtrasada: 0, sinEmparejar: 1, sinHora: 0, masAntigua: '2026-10-08T23:00:00Z', diasConPrueba: 0 },
    ],
    apuestas: [{ banco: 'papel', sport: 'tennis', competicion: 'atp', n: 5, fuenteAtrasada: 5, sinEmparejar: 0, sinHora: 0, sinRegistro: 0, porLiquidar: 0, masAntigua: '2026-09-30T10:00:00Z', importe: 100 }],
    total: { predicciones: 121, apuestas: 5 },
  });
  const tenis = hs.find((x) => /tennis · atp/.test(x.texto))!;
  assert.equal(tenis.nivel, 'aviso');
  assert.match(tenis.texto, /120 predicción\(es\).*118 posteriores al último resultado de su fuente \(2026-01-17\).*2 que la fuente cubre y no aparecen/);
  assert.match((tenis.accion ?? []).join(' '), /npm run update-data/);
  assert.match(hs.find((x) => /nhl · nhl/.test(x.texto))!.texto, /1 que la fuente cubre y no aparecen/);
  // Revisión quant: el doctor dice lo mismo que el freno.
  const dosCompeticiones = (freno: boolean) =>
    comprobarVencidas({
      ...vacio,
      freno,
      competiciones: [
        { sport: 'tennis', competicion: 'atp', ultimoResultado: '2026-01-17', vencidas: 120, fuenteAtrasada: 118, sinEmparejar: 2, sinHora: 0, masAntigua: '2026-01-20T10:00:00Z', diasConPrueba: 30 },
        { sport: 'football', competicion: 'epl', ultimoResultado: '2026-10-17', vencidas: 1, fuenteAtrasada: 1, sinEmparejar: 0, sinHora: 0, masAntigua: '2026-10-19T19:00:00Z', diasConPrueba: 1 },
      ],
      total: { predicciones: 121, apuestas: 0 },
    });
  const [atp, epl] = dosCompeticiones(true);
  assert.match(atp.texto, /el banco ya no apuesta en esta competición/);
  assert.match(epl.texto, /aún no frena: hacen falta pruebas de 2 días distintos de los últimos 30 \(hay 1\)/);
  assert.match(dosCompeticiones(false)[0].texto, /el freno de la política está apagado/);
  const banco = hs.find((x) => /papel/.test(x.texto))!;
  assert.equal(banco.nivel, 'aviso');
  assert.match(banco.texto, /5 apuesta\(s\) pendiente\(s\).*Siguen pendientes \(100\.00 que cuentan en los topes\): no se dan por jugadas ni por canceladas/);
  // Revisión quant: 100 vencidos con un tope de 10 % de 1000 = todo el tope. Eso es un error.
  const conBanco = comprobarVencidas({ ...vacio, apuestas: [{ banco: 'papel', sport: 'baseball', competicion: 'mlb', n: 5, fuenteAtrasada: 5, sinEmparejar: 0, sinHora: 0, sinRegistro: 0, porLiquidar: 0, masAntigua: '2026-09-30T23:00:00Z', importe: 100 }], total: { predicciones: 0, apuestas: 5 } }, { saldo: 1000, topeTotal: 0.1 });
  const e = conBanco.find((x) => x.nivel === 'error')!;
  assert.match(e.texto, /100\.00 en apuestas vencidas sin resultado: 100 % de su tope de exposición/);
  assert.equal(comprobarVencidas({ ...vacio, apuestas: [{ banco: 'papel', sport: 'baseball', competicion: 'mlb', n: 1, fuenteAtrasada: 1, sinEmparejar: 0, sinHora: 0, sinRegistro: 0, porLiquidar: 0, masAntigua: '2026-09-30T23:00:00Z', importe: 10 }], total: { predicciones: 0, apuestas: 1 } }, { saldo: 1000, topeTotal: 0.1 }).some((x) => x.nivel === 'error'), false, '10 de 100: aviso, no error');
});

test('APP_TIMEZONE mal escrita: error, porque los límites de pérdida quedan sin evaluar (revisión quant)', () => {
  const mal = comprobarConfiguracion({ ...base, valoresProceso: { ...base.valoresProceso, APP_TIMEZONE: 'Europe/Madird' } });
  const e = buscar(mal, /APP_TIMEZONE/);
  assert.equal(e?.nivel, 'error');
  assert.match(e!.texto, /Europe\/Madird/);
  assert.match(e!.texto, /sin evaluar/);
  const bien = comprobarConfiguracion({ ...base, valoresProceso: { ...base.valoresProceso, APP_TIMEZONE: 'Europe/Madrid' } });
  assert.equal(buscar(bien, /APP_TIMEZONE/)?.nivel ?? 'ok', 'ok');
  assert.equal(buscar(comprobarConfiguracion(base), /APP_TIMEZONE.*no es una zona/), undefined);
});

test('almacenamiento: avisa si no cabe la próxima copia y si hay apuestas liquidadas con otro partido (24-dic)', () => {
  const base = {
    layout: 'split' as const, history: { ruta: '/d/history.db', mb: 40 }, ledger: { ruta: '/d/ledger.db', mb: 1200 }, preSplit: [], legacySinPartir: null, legadoFaltan: [], migracionesFallidas: [],
    backup: null, copiasLocales: 0, backupHoras: 24, s3: false, apuestasRegistradas: 0, retencion: null, snapshots: 0, ejecuciones: [], muertas: 0,
  };
  const ahora = new Date('2026-12-24T10:00:00Z');
  const de = (x: object) => comprobarAlmacenamiento({ ...base, ...x }, ahora).map((y) => `${y.nivel}: ${y.texto}`).join('\n');
  assert.doesNotMatch(de({}), /No hay sitio|otro partido/);
  assert.doesNotMatch(de({ libre: { copiasMb: 9000, temporalMb: 9000, mismoDisco: true } }), /No hay sitio/);
  assert.match(de({ libre: { copiasMb: 4000, temporalMb: 4000, mismoDisco: true } }), /error: No hay sitio.*4800 MB/);
  assert.match(de({ libre: { copiasMb: 90_000, temporalMb: 2000, mismoDisco: false } }), /No hay sitio.*temporal/);
  assert.match(de({ liquidadasMal: { papel: 3, estrategias: 2 } }), /aviso: 5 apuesta\(s\).*3 del banco, 2 de estrategias/);
  assert.doesNotMatch(de({ liquidadasMal: { papel: 0, estrategias: 0 } }), /otro partido/);
});

test('las cuotas reales cuyo equipo no está en el archivo se listan por liga, una vez, y solo donde hay modelo (24-dic)', async () => {
  const { getDb } = await import('../db.ts');
  const db = getDb();
  // Hay modelo donde hay partidos: bundesliga y ncaab sí; la Champions y la Euroliga, no.
  db.exec("INSERT INTO fb_matches (league, season, match_date, home_id, away_id, home_goals, away_goals, result) VALUES ('bundesliga', 2027, '20261205', 'a', 'b', 1, 0, 'H')");
  db.exec("INSERT INTO bb_games (league, season, game_date, home_id, away_id, home_pts, away_pts) VALUES ('ncaab', 2027, '20261205', 'a', 'b', 70, 60)");
  const fb = db.prepare("INSERT INTO fb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, source) VALUES (?, ?, '2026-12-28T15:00:00Z', ?, ?, ?, ?, ?)");
  fb.run('f1', 'bundesliga', 'TSG Nueva', 'FC Conocido', null, 'fc-conocido', 'live');
  fb.run('f2', 'bundesliga', 'Otro Nuevo', 'TSG Nueva', null, null, 'live');
  fb.run('f3', 'bundesliga', 'Inventado', 'FC Conocido', null, 'fc-conocido', 'fixture');
  fb.run('f4', 'ucl', 'Sin Modelo', 'Tampoco', null, null, 'live');
  const bb = db.prepare("INSERT INTO bb_upcoming (id, league, commence_time, home_name, away_name, home_id, away_id, source) VALUES (?, ?, '2026-12-28T15:00:00Z', ?, ?, ?, ?, 'live')");
  bb.run('b1', 'ncaab', 'Colegio Perdido', 'Colegio Bueno', null, 'colegio-bueno');
  bb.run('b2', 'euroleague', 'Club Europeo', 'Otro Europeo', null, null);
  const filas = nombresSinEquipo(db);
  assert.deepEqual(filas.map((f) => `${f.liga}: ${f.nombre}`), ['bundesliga: Otro Nuevo', 'bundesliga: TSG Nueva', 'ncaab: Colegio Perdido']);

  const [uno, ...resto] = comprobarNombresSinEquipo(filas);
  assert.equal(resto.length, 0, 'una sola línea');
  assert.equal(uno.nivel, 'aviso');
  assert.match(uno.texto, /^3 nombre\(s\).*bundesliga: Otro Nuevo, TSG Nueva; ncaab: Colegio Perdido$/);
  assert.ok(uno.accion?.length);
  assert.deepEqual(comprobarNombresSinEquipo([]), []);
  // Con cientos de universidades no se imprime todo, y se dice cuántos faltan.
  const muchos = comprobarNombresSinEquipo(Array.from({ length: 60 }, (_, i) => ({ liga: 'ncaab', nombre: `Colegio ${i}` })))[0].texto;
  assert.match(muchos, /^60 nombre/);
  assert.match(muchos, /Colegio 39 y 20 más$/);
});
