import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import './test/setup.ts';

const { fingerprint, versionsFor, stampPredictionVersions, _resetVersionCache, MODEL_FILES } = await import('./versions.ts');
const { getDb } = await import('./db.ts');

test('la huella cambia si cambia UN byte, y no cambia si no cambia nada', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huella-'));
  const f = path.join(dir, 'modelo.ts');
  fs.writeFileSync(f, 'export const K = 20;\n');
  const a = fingerprint([f]);
  assert.equal(fingerprint([f]), a);
  fs.writeFileSync(f, 'export const K = 21;\n');
  assert.notEqual(fingerprint([f]), a);
  assert.match(a, /^[0-9a-f]{12}$/);
});

test('versiones de los cinco deportes, con el formato esperado', () => {
  _resetVersionCache();
  for (const s of ['tennis', 'football', 'basketball', 'baseball', 'nfl'] as const) {
    const v = versionsFor(s);
    assert.match(v.model_version, new RegExp(`^${s}-[0-9a-f]{12}$`));
    assert.match(v.model_config_version, /^[0-9a-f]{12}$/);
    assert.match(v.calibration_version, /^[0-9a-f]{12}$/);
    assert.match(v.strategy_version, /^[0-9a-f]{12}$/);
    assert.ok(v.data_version.length > 0);
  }
  // Modelos distintos, huellas distintas: un cambio en el fútbol no mueve la del tenis.
  assert.notEqual(versionsFor('tennis').model_version.split('-')[1], versionsFor('football').model_version.split('-')[1]);
});

// Todo lo que corre al predecir está en la huella, salvo lo que no puede mover un número (revisión de
// quant-reviewer de la propuesta 4: el blend, la calibración, el de-vig y los repos quedaban fuera, y
// cambiarlos movía la cifra publicada sin cambiar ninguna versión).
// `soloPorDb`: infraestructura que solo puede estar ahí porque la arrastra db.ts (revisión de
// quant-reviewer: si un predict.ts importara una ayuda que mueve números desde uno de estos ficheros,
// la lista por patrón la habría dejado pasar).
const SIN_HUELLA: { re: RegExp; porque: string; soloPorDb: boolean }[] = [
  { re: /^db(\.ts$|\/)/, porque: 'la base de datos: conexión, capas y migraciones', soloPorDb: true },
  { re: /(^|\/)(policy)?[sS]chema\.ts$/, porque: 'definiciones de tablas, que db.ts carga todas', soloPorDb: true },
  { re: /^(config|features|types)\.ts$/, porque: 'configuración, interruptores y tipos', soloPorDb: true },
  { re: /^freshness\.ts$/, porque: 'qué próximos se listan (frescura de las cuotas); no mueve ninguna cifra', soloPorDb: false },
  { re: /^(security\/errors|auth\/sessions|prematch\/tiempo)\.ts$/, porque: 'infraestructura que arrastra db.ts', soloPorDb: true },
  { re: /^(football\/ingest|baseball\/ingest)\//, porque: 'ingestas que arrastran las migraciones de db.ts', soloPorDb: true },
  { re: /^numeros\.ts$/, porque: 'formato de cifras para texto', soloPorDb: false },
  { re: /^explicaciones\//, porque: 'el catálogo de frases', soloPorDb: false },
  { re: /\/explicar\.ts$/, porque: 'el resumen de la tarjeta (propuesta 4)', soloPorDb: false },
  { re: /^nhl\/equipos\.ts$/, porque: 'nombres de equipos', soloPorDb: false },
  { re: /^(experiments\/registry|evaluation\/metrics|evaluation\/sample)\.ts$/, porque: 'informes de evaluación de la UFC; no entran en la predicción', soloPorDb: false },
];
const DIR_DEPORTE: Record<string, string> = { tennis: 'model', football: 'football', basketball: 'basketball', baseball: 'baseball', nfl: 'nfl', nhl: 'nhl', ufc: 'ufc' };
const SRC_DIR = import.meta.dirname;
/** Los imports de código (no los de solo tipos) relativos de un fichero, como rutas desde src/. */
function importsDe(f: string): { ruta: string; nombres: string }[] {
  const texto = fs.readFileSync(path.join(SRC_DIR, f), 'utf8');
  const ruta = (r: string) => path.posix.normalize(path.posix.join(path.posix.dirname(f), r));
  const out: { ruta: string; nombres: string }[] = [];
  for (const m of texto.matchAll(/^\s*(?:import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+(['"])(\.[^'"]+)\2/gm)) {
    if (/^\{\s*(type\s+\w+\s*,?\s*)+\}$/.test(m[1].trim())) continue;
    out.push({ ruta: ruta(m[3]), nombres: m[1] });
  }
  for (const m of texto.matchAll(/^\s*import\s+(['"])(\.[^'"]+)\1/gm)) out.push({ ruta: ruta(m[2]), nombres: '' });
  // Un import dinámico relativo no se puede seguir aquí: mejor que falle y se mire a mano.
  const dinamico = texto.split('\n').find((l) => /\bimport\(\s*['"`]\./.test(l) && !/^\s*(export\s+)?type\s|typeof\s+import\(|:\s*import\(/.test(l));
  assert.equal(dinamico, undefined, `${f}: import dinámico relativo; el test de la huella no lo ve`);
  return out;
}
function cierre(desde: string[]): Set<string> {
  const vistos = new Set<string>();
  const cola = [...desde];
  while (cola.length) {
    const f = cola.pop()!;
    if (vistos.has(f)) continue;
    vistos.add(f);
    assert.ok(fs.existsSync(path.join(SRC_DIR, f)), `${f} existe (un fichero que falta cuenta como «(falta)» en la huella)`);
    for (const d of importsDe(f)) cola.push(d.ruta);
  }
  return vistos;
}

test('la huella cubre todo el código que corre al predecir, menos lo que no mueve números', () => {
  const deDb = cierre(['db.ts']);
  for (const [sport, files] of Object.entries(MODEL_FILES)) {
    const dir = DIR_DEPORTE[sport];
    assert.ok(files.includes(`${dir}/predict.ts`), `${sport}: predict.ts en la huella`);
    const vistos = cierre([`${dir}/predict.ts`, ...files]);
    const fuera = [...vistos].filter((f) => !files.includes(f) && !SIN_HUELLA.some((x) => x.re.test(f) && (!x.soloPorDb || deDb.has(f))));
    assert.deepEqual(fuera, [], `${sport}: corre al predecir y no está en la huella`);
    for (const f of files) assert.ok(!/explicar\.ts$|^explicaciones\//.test(f), `${sport}: ${f} es texto y no debe abrir versiones`);
  }
});

test('ningún fichero de la huella toma de explicar.ts nada más que el resumen', () => {
  for (const dir of Object.values(DIR_DEPORTE)) assert.ok(fs.existsSync(path.join(SRC_DIR, dir, 'explicar.ts')), `${dir}: tiene su explicar.ts`);
  for (const f of new Set(Object.values(MODEL_FILES).flat())) {
    for (const d of importsDe(f).filter((x) => x.ruta.endsWith('/explicar.ts'))) {
      const nombres = d.nombres.replace(/[{}]/g, '').split(',').map((x) => x.trim()).filter(Boolean);
      for (const n of nombres) assert.match(n, /^(resumen\w+|buildSummary)$/, `${f} toma «${n}» de explicar.ts`);
    }
  }
});

const db = getDb();
const alta = (key: string) =>
  db
    .prepare(
      `INSERT INTO bb_prediction_log (game_key, league, upcoming_id, commence_time, home_id, away_id, home_name, away_name, prob_home, reliability, predicted_at)
       VALUES (?, 'nba', 'u', '2026-10-22T23:30:00Z', 'bos', 'nyk', 'Celtics', 'Knicks', 0.6, 'high', '2026-10-20T10:00:00Z')
       ON CONFLICT(game_key) DO NOTHING`,
    )
    .run(key);
const versiones = (key: string) => db.prepare('SELECT model_version, git_commit, data_version FROM bb_prediction_log WHERE game_key = ?').get(key) as Record<string, string | null>;

test('una predicción NUEVA queda estampada con sus versiones', () => {
  stampPredictionVersions('bb_prediction_log', 'game_key', 'nueva', 'basketball', alta('nueva'));
  assert.match(String(versiones('nueva').model_version), /^basketball-/);
  assert.ok(versiones('nueva').data_version);
});

test('una predicción que YA existía no recibe las versiones de hoy', () => {
  // Una fila antigua, anterior al versionado: sin versión.
  alta('antigua');
  assert.equal(versiones('antigua').model_version, null);
  // Otra pasada la vuelve a «registrar»: el INSERT no inserta (0 cambios) y no se estampa.
  stampPredictionVersions('bb_prediction_log', 'game_key', 'antigua', 'basketball', alta('antigua'));
  assert.equal(versiones('antigua').model_version, null, 'inventarle un origen sería peor que no tenerlo');
});

// TEST NEGATIVO: la versión se fija una vez.
test('la versión de una predicción no se puede cambiar después', () => {
  assert.throws(
    () => db.prepare("UPDATE bb_prediction_log SET model_version = 'basketball-otra' WHERE game_key = 'nueva'").run(),
    /no se reescribe/,
  );
});
