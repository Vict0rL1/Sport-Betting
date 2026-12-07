#!/usr/bin/env python3
"""Agente de calidad de Sports Predictor: registro, evaluación y reporte.

Solo lectura sobre la app. No hace NINGUNA petición de red: lee lo que ejecutar.sh dejó en --trab
(la base publicada, el libro mayor que escribió el servidor y las respuestas de su API).

Escribe, solo añadiendo:
  registro/predicciones.jsonl  una línea por predicción, guardada ANTES del inicio, encadenada por
                               SHA-256 (cambiar o borrar una línea vieja rompe la cadena y se avisa)
  registro/resultados.jsonl    el resultado real de cada partido, cuando llega
  registro/ejecuciones.jsonl   una línea por corrida: ok o el paso que falló
y además reportes/AAAA-MM-DD.md (+ .json), estado.json y salida/resumen.json (para el aviso).

No recomienda apuestas, no calcula importes ni lista partidos con sus probabilidades.
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import hashlib
import json
import math
import os
import random
import sqlite3
import sys
from zoneinfo import ZoneInfo

UTC = dt.timezone.utc
NOMBRE = {"nhl": "NHL", "nfl": "NFL"}
TABLA_LOG = {"nhl": "nhl_prediction_log", "nfl": "naf_prediction_log"}
MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"]


# ---------------------------------------------------------------------------- utilidades
def ahora_utc() -> dt.datetime:
    fijo = os.environ.get("AGENTE_AHORA")  # solo para pruebas
    return dt.datetime.fromisoformat(fijo.replace("Z", "+00:00")) if fijo else dt.datetime.now(UTC)


def iso(t: dt.datetime) -> str:
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_t(s: str | None) -> dt.datetime | None:
    if not s:
        return None
    s = s.strip()
    if len(s) == 8 and s.isdigit():
        return dt.datetime(int(s[:4]), int(s[4:6]), int(s[6:]), tzinfo=UTC)
    if len(s) == 10:
        return dt.datetime.fromisoformat(s).replace(tzinfo=UTC)
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(UTC)


def fecha_larga(d: dt.date) -> str:
    return f"{d.day} {MESES[d.month - 1]} {d.year}"


def leer_jsonl(ruta: str) -> list[dict]:
    if not os.path.exists(ruta):
        return []
    with open(ruta, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def anexar_jsonl(ruta: str, filas: list[dict]) -> None:
    if not filas:
        return
    with open(ruta, "a", encoding="utf-8") as f:
        for r in filas:
            f.write(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n")


def leer_json(ruta: str, defecto):
    try:
        with open(ruta, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return defecto


def huella(previo: str, fila: dict) -> str:
    cuerpo = {k: v for k, v in fila.items() if k not in ("hash", "hash_previo")}
    texto = previo + json.dumps(cuerpo, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


def pct(x: float | None, dec: int = 1) -> str:
    return "—" if x is None else f"{100 * x:.{dec}f} %".replace(".", ",")


def num(x: float | None, dec: int = 3) -> str:
    return "—" if x is None else f"{x:.{dec}f}".replace(".", ",")


# ---------------------------------------------------------------------------- métricas
def brier(p: float, y: int) -> float:
    return (p - y) ** 2


def logloss(p: float, y: int) -> float:
    p = min(max(p, 1e-6), 1 - 1e-6)
    return -(y * math.log(p) + (1 - y) * math.log(1 - p))


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float] | None:
    if n == 0:
        return None
    ph = k / n
    den = 1 + z * z / n
    centro = (ph + z * z / (2 * n)) / den
    mitad = z * math.sqrt(ph * (1 - ph) / n + z * z / (4 * n * n)) / den
    return max(0.0, centro - mitad), min(1.0, centro + mitad)


def bootstrap_media(valores: list[float], veces: int, rng: random.Random) -> tuple[float, float] | None:
    n = len(valores)
    if n < 2:
        return None
    medias = sorted(sum(valores[rng.randrange(n)] for _ in range(n)) / n for _ in range(veces))
    return medias[int(0.025 * veces)], medias[int(0.975 * veces) - 1]


def bootstrap_dif_grupos(a: list[float], b: list[float], veces: int, rng: random.Random):
    if len(a) < 2 or len(b) < 2:
        return None
    difs = []
    for _ in range(veces):
        ma = sum(a[rng.randrange(len(a))] for _ in range(len(a))) / len(a)
        mb = sum(b[rng.randrange(len(b))] for _ in range(len(b))) / len(b)
        difs.append(ma - mb)
    difs.sort()
    return difs[int(0.025 * veces)], difs[int(0.975 * veces) - 1]


def evaluar(casos: list[dict], base_local: float, veces: int, rng: random.Random) -> dict:
    """casos: {p (prob. del local), y (1 si ganó el local), pm (prob. de mercado o None)}."""
    n = len(casos)
    if n == 0:
        return {"n": 0}
    aciertos = sum(1 for c in casos if (c["p"] >= 0.5) == (c["y"] == 1))
    b_mod = [brier(c["p"], c["y"]) for c in casos]
    b_base = [brier(base_local, c["y"]) for c in casos]
    l_mod = [logloss(c["p"], c["y"]) for c in casos]
    l_base = [logloss(base_local, c["y"]) for c in casos]
    dif = [m - b for m, b in zip(b_mod, b_base)]
    # Calibración: probabilidad del favorito del modelo contra cuántas veces ganó.
    tramos = [(0.50, 0.55), (0.55, 0.60), (0.60, 0.65), (0.65, 0.70), (0.70, 1.01)]
    cal, ece = [], 0.0
    for lo, hi in tramos:
        grupo = [c for c in casos if lo <= max(c["p"], 1 - c["p"]) < hi]
        if not grupo:
            continue
        pm = sum(max(c["p"], 1 - c["p"]) for c in grupo) / len(grupo)
        obs = sum(1 for c in grupo if (c["p"] >= 0.5) == (c["y"] == 1)) / len(grupo)
        ece += len(grupo) / n * abs(pm - obs)
        cal.append({"tramo": f"{int(lo*100)}–{min(int(hi*100), 100)} %", "n": len(grupo), "prob_media": pm, "acierto": obs})
    con_mercado = [c for c in casos if c.get("pm") is not None]
    mercado = None
    if con_mercado:
        mercado = {
            "n": len(con_mercado),
            "brier_modelo": sum(brier(c["p"], c["y"]) for c in con_mercado) / len(con_mercado),
            "brier_mercado": sum(brier(c["pm"], c["y"]) for c in con_mercado) / len(con_mercado),
        }
    return {
        "n": n,
        "aciertos": aciertos,
        "acierto": aciertos / n,
        "acierto_ic95": wilson(aciertos, n),
        "acierto_esperado": sum(max(c["p"], 1 - c["p"]) for c in casos) / n,
        "brier": sum(b_mod) / n,
        "brier_ic95": bootstrap_media(b_mod, veces, rng),
        "brier_referencia": sum(b_base) / n,
        "logloss": sum(l_mod) / n,
        "logloss_referencia": sum(l_base) / n,
        "dif_brier": sum(dif) / n,
        "dif_brier_ic95": bootstrap_media(dif, veces, rng),
        "ece": ece,
        "calibracion": cal,
        "mercado": mercado,
    }


def etiqueta_n(n: int, cfg: dict) -> str:
    if n < cfg["n_minimo"]:
        return f"muy pocos casos (menos de {cfg['n_minimo']}): no permite conclusiones"
    if n < cfg["n_orientativo"]:
        return f"orientativo (menos de {cfg['n_orientativo']} casos): el margen de error es amplio"
    return "muestra suficiente para una lectura estable"


# ---------------------------------------------------------------------------- datos
def abrir_ro(ruta: str) -> sqlite3.Connection | None:
    if not os.path.exists(ruta):
        return None
    c = sqlite3.connect(f"file:{ruta}?mode=ro", uri=True)
    c.row_factory = sqlite3.Row
    return c


def tasa_local(h: sqlite3.Connection, deporte: str, temporada_actual: int) -> tuple[float, int, str]:
    """Referencia sencilla: proporción de victorias locales en las 3 temporadas anteriores."""
    desde = temporada_actual - 3
    if deporte == "nhl":
        sql = ("SELECT AVG(home_goals > away_goals), COUNT(*) FROM nhl_games WHERE home_goals IS NOT NULL "
               "AND home_goals != away_goals AND CAST(game_type AS TEXT) = '2' AND season >= ? AND season < ?")
    else:
        sql = ("SELECT AVG(home_points > away_points), COUNT(*) FROM naf_games WHERE home_points IS NOT NULL "
               "AND home_points != away_points AND playoff = 0 AND season >= ? AND season < ?")
    tasa, n = h.execute(sql, (desde, temporada_actual)).fetchone()
    return float(tasa or 0.5), int(n or 0), f"temporadas {desde}–{temporada_actual - 1}"


def resultado(h: sqlite3.Connection, fila: dict):
    """Devuelve (gana_local 1/0, marcador, id_partido) o None si aún no hay resultado. Empate → (None, …)."""
    partes = fila["id"].split("|")
    if fila["deporte"] == "nhl":
        dia = dt.date.fromisoformat(partes[1])
        r = h.execute(
            "SELECT id, home_goals, away_goals FROM nhl_games WHERE home_id = ? AND away_id = ? "
            "AND game_date BETWEEN ? AND ? AND home_goals IS NOT NULL ORDER BY game_date LIMIT 1",
            (fila["id_local"], fila["id_visitante"], str(dia - dt.timedelta(days=1)), str(dia + dt.timedelta(days=1))),
        ).fetchone()
        if not r:
            return None
        gl, gv = r["home_goals"], r["away_goals"]
    else:
        temporada, semana = int(partes[1]), int(partes[2])
        r = h.execute(
            "SELECT id, home_points, away_points FROM naf_games WHERE season = ? AND week = ? AND home_id = ? "
            "AND away_id = ? AND home_points IS NOT NULL LIMIT 1",
            (temporada, semana, fila["id_local"], fila["id_visitante"]),
        ).fetchone()
        if not r:
            return None
        gl, gv = r["home_points"], r["away_points"]
    gana = None if gl == gv else (1 if gl > gv else 0)
    return gana, f"{gv}-{gl}", str(r["id"])


# ---------------------------------------------------------------------------- principal
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raiz", required=True)
    ap.add_argument("--trab", required=True)
    ap.add_argument("--inicio", required=True)
    ap.add_argument("--fallo-paso", default="")
    ap.add_argument("--fallo-detalle", default="")
    a = ap.parse_args()

    raiz, trab = a.raiz, a.trab
    cfg = leer_json(os.path.join(raiz, "agente", "config.json"), {})
    zona = ZoneInfo(cfg.get("zona_horaria", "America/Vancouver"))
    ahora = ahora_utc()
    hoy = ahora.astimezone(zona).date()
    rng = random.Random(cfg.get("semilla", 1))
    veces = int(cfg.get("bootstrap", 2000))
    reg_dir = os.path.join(raiz, "registro")
    os.makedirs(reg_dir, exist_ok=True)
    os.makedirs(os.path.join(raiz, "reportes"), exist_ok=True)
    os.makedirs(os.path.join(raiz, "salida"), exist_ok=True)

    p_pred = os.path.join(reg_dir, "predicciones.jsonl")
    p_res = os.path.join(reg_dir, "resultados.jsonl")
    p_ejec = os.path.join(reg_dir, "ejecuciones.jsonl")
    p_estado = os.path.join(raiz, "estado.json")
    estado = leer_json(p_estado, {})
    problemas: list[dict] = []  # {clave, texto, aviso (bool: merece notificación)}

    def problema(clave: str, texto: str, aviso: bool = True):
        problemas.append({"clave": clave, "texto": texto, "aviso": aviso})

    fallo_paso = a.fallo_paso.strip()
    # Del error, la última línea útil (p. ej. «fatal: …»), en una sola línea.
    lineas_err = [l.strip() for l in a.fallo_detalle.splitlines() if l.strip()]
    fallo_detalle = " ".join((lineas_err[-1] if lineas_err else "").split())
    if fallo_paso:
        problema(f"fallo:{fallo_paso}", f"La corrida falló en el paso «{fallo_paso}»: {fallo_detalle[:200]}")

    # --- 1. Integridad del registro existente
    predicciones = leer_jsonl(p_pred)
    previo, rotas = "", []
    for f in predicciones:
        if f.get("hash_previo") != previo or huella(previo, f) != f.get("hash"):
            rotas.append(f.get("n"))
        previo = f.get("hash", "")
    if rotas:
        problema("integridad:predicciones",
                 f"El registro de predicciones fue modificado después de guardarse (primera línea afectada: n.º {rotas[0]}).")
    ultimo_hash = predicciones[-1]["hash"] if predicciones else ""
    ya = {f["id"] for f in predicciones}

    h = abrir_ro(os.path.join(trab, "data", "history.db"))
    ledger = abrir_ro(os.path.join(trab, "data", "ledger.db"))
    api = {}
    for nombre in glob.glob(os.path.join(trab, "api", "*.json")):
        api[os.path.basename(nombre)[:-5]] = leer_json(nombre, None)
    sha_base = open(os.path.join(trab, "sha256")).read().strip() if os.path.exists(os.path.join(trab, "sha256")) else None

    # --- 2. Captura: predicciones que la app registró antes del inicio, dentro de la ventana
    nuevas: list[dict] = []
    descartes = {"despues_del_inicio": 0, "fuera_de_ventana": 0, "demo": 0, "ya_registradas": 0}
    faltan_en_ventana = {d: 0 for d in cfg["deportes_captura"]}
    en_ventana = {d: 0 for d in cfg["deportes_captura"]}
    limite = ahora + dt.timedelta(hours=cfg["ventana_captura_horas"])
    margen = dt.timedelta(minutes=cfg["margen_minutos_antes_inicio"])
    fuentes_juego = {}
    calidad_faltante: dict[str, dict[str, int]] = {d: {} for d in cfg["deportes_captura"]}
    for d in cfg["deportes_captura"]:
        lista = api.get(f"api_{d}_games_upcoming") or []
        for it in lista:
            g = it.get("game", {})
            clave = (it.get("confianza") or {}).get("matchKey")
            if clave:
                fuentes_juego[(d, clave)] = g.get("source")
            ini = parse_t(g.get("commence_time"))
            if ini and ahora + margen < ini <= limite:
                for item in ((it.get("confianza") or {}).get("calidadDatos") or {}).get("items", []):
                    if item.get("estado") in ("desconocido", "aviso", "falta"):
                        t = item.get("texto", "").split(":")[0].split("(")[0].strip()
                        calidad_faltante[d][t] = calidad_faltante[d].get(t, 0) + 1

    meta = api.get("api_meta") or {}
    demo_global = bool(meta.get("demoFixtures"))
    if ledger is not None and not fallo_paso:
        for d in cfg["deportes_captura"]:
            filas = ledger.execute(f"SELECT * FROM {TABLA_LOG[d]} ORDER BY commence_time, match_key").fetchall()
            for r in filas:
                ini, pred = parse_t(r["commence_time"]), parse_t(r["predicted_at"])
                clave = f"{r['match_key']}"
                if not ini or not pred:
                    continue
                if ahora + margen < ini <= limite:
                    en_ventana[d] += 1
                if pred >= ini:
                    descartes["despues_del_inicio"] += 1
                    continue
                if not (ahora + margen < ini <= limite):
                    descartes["fuera_de_ventana"] += 1
                    continue
                fuente = fuentes_juego.get((d, clave))
                if demo_global or (fuente and "demo" in str(fuente).lower()):
                    descartes["demo"] += 1
                    continue
                if clave in ya:
                    descartes["ya_registradas"] += 1
                    continue
                cols = r.keys()
                mostrada = r["shown_home"] if "shown_home" in cols and r["shown_home"] is not None else r["prob_home"]
                fila = {
                    "n": len(predicciones) + len(nuevas) + 1,
                    "id": clave,
                    "deporte": d,
                    "tipo": "real",
                    "evento": f"{r['away_name']} @ {r['home_name']}",
                    "id_local": r["home_id"],
                    "id_visitante": r["away_id"],
                    "inicio_utc": iso(ini),
                    "predicha_utc": iso(pred),
                    "guardada_utc": iso(ahora),
                    "p_local": round(float(mostrada), 6),
                    "p_local_cruda": round(float(r["prob_home"]), 6),
                    "p_mercado_local": None if r["market_prob_home"] is None else round(float(r["market_prob_home"]), 6),
                    "fuente_mercado": ("líneas publicadas de nflverse (no The Odds API)"
                                       if d == "nfl" and r["market_prob_home"] is not None else None),
                    "fiabilidad": r["reliability"],
                    "version_modelo": r["model_version"],
                    "version_config": r["model_config_version"],
                    "version_calibracion": r["calibration_version"],
                    "version_datos": r["data_version"],
                    "commit_app": r["git_commit"],
                    "rama_app": cfg["rama_app"],
                    "base_sha256": sha_base,
                }
                fila["hash_previo"] = ultimo_hash
                fila["hash"] = huella(ultimo_hash, fila)
                ultimo_hash = fila["hash"]
                nuevas.append(fila)
                ya.add(clave)
        for d in cfg["deportes_captura"]:
            faltan_en_ventana[d] = sum(
                1 for it in (api.get(f"api_{d}_games_upcoming") or [])
                if (lambda ini: ini and ahora + margen < ini <= limite)(parse_t(it.get("game", {}).get("commence_time")))
                and (it.get("confianza") or {}).get("matchKey") not in ya
            )
            if faltan_en_ventana[d]:
                problema(f"sin_captura:{d}",
                         f"{NOMBRE[d]}: {faltan_en_ventana[d]} {'partido' if faltan_en_ventana[d] == 1 else 'partidos'} de las próximas {cfg['ventana_captura_horas']} h "
                         "no tienen predicción guardada.")
    anexar_jsonl(p_pred, nuevas)
    predicciones += nuevas

    # --- 3. Resultados reales
    resultados = {r["id"]: r for r in leer_jsonl(p_res)}
    nuevos_res = []
    pendientes_viejos = {d: 0 for d in cfg["deportes_captura"]}
    if h is not None:
        for f in predicciones:
            if f["id"] in resultados:
                continue
            ini = parse_t(f["inicio_utc"])
            if ini > ahora:
                continue
            res = resultado(h, f)
            if res is None:
                if ahora - ini > dt.timedelta(hours=cfg["horas_resultado_pendiente"]):
                    pendientes_viejos[f["deporte"]] += 1
                continue
            gana, marcador, id_partido = res
            nuevos_res.append({"id": f["id"], "deporte": f["deporte"], "gana_local": gana, "marcador_visitante_local": marcador,
                               "id_partido": id_partido, "fuente": "base publicada data-latest", "base_sha256": sha_base,
                               "anotado_utc": iso(ahora)})
    anexar_jsonl(p_res, nuevos_res)
    for r in nuevos_res:
        resultados[r["id"]] = r
    for d, k in pendientes_viejos.items():
        if k:
            problema(f"pendientes:{d}", f"{NOMBRE[d]}: {k} {'partido jugado' if k == 1 else 'partidos jugados'} hace más de "
                     f"{cfg['horas_resultado_pendiente']} h sin resultado en la base.")

    # --- 4. Estado de los datos
    datos = []
    if h is not None:
        m = {r["key"]: r["value"] for r in h.execute("SELECT key, value FROM meta")}
        construida = parse_t(m.get("updated_at"))
        edad = (ahora - construida).total_seconds() / 3600 if construida else None
        datos.append(("Base publicada (data-latest)", f"construida {iso(construida) if construida else 'DESCONOCIDO'}"
                      + (f", hace {edad:.0f} h" if edad is not None else "")
                      + (", SHA-256 verificado" if sha_base else "")))
        if edad is None or edad > cfg["horas_datos_viejos"]:
            problema("datos_viejos:base", f"La base publicada tiene {'?' if edad is None else f'{edad:.0f}'} h "
                     f"(límite {cfg['horas_datos_viejos']} h): el trabajo nocturno de GitHub puede haber fallado.")
        ult_nhl = h.execute("SELECT MAX(game_date) FROM nhl_games WHERE home_goals IS NOT NULL").fetchone()[0]
        ult_nfl = h.execute("SELECT MAX(game_date) FROM naf_games WHERE home_points IS NOT NULL").fetchone()[0]
        prox_nhl = h.execute("SELECT COUNT(*), MIN(commence_time) FROM nhl_upcoming WHERE commence_time > ?", (iso(ahora),)).fetchone()
        prox_nfl = h.execute("SELECT COUNT(*), MIN(commence_time) FROM naf_upcoming WHERE commence_time > ?", (iso(ahora),)).fetchone()
        datos.append(("NHL", f"resultados hasta {ult_nhl}; {prox_nhl[0]} partidos en calendario (fuente: sportsdataverse)"))
        datos.append(("NFL", f"resultados hasta {ult_nfl[:4]}-{ult_nfl[4:6]}-{ult_nfl[6:]}; {prox_nfl[0]} partidos en calendario (fuente: nflverse)"
                      if ult_nfl else "sin resultados"))
    elif not fallo_paso:  # si ya falló un paso, esto es consecuencia y no un aviso aparte
        problema("datos:sin_base", "No se pudo abrir la base publicada.")
    datos.append(("Cuotas", "No se consulta The Odds API: 0 peticiones en esta corrida. "
                  "Sin cuotas, solo la NFL tiene referencia de mercado (líneas de nflverse)."))
    datos.append(("Datos demo", "No se usan (DEMO_FIXTURES=off)." + (f" Descartadas {descartes['demo']} filas demo." if descartes["demo"] else "")))
    if demo_global:
        problema("demo:activo", "La app respondió con datos demo activados: no se guardó ninguna predicción.")

    # --- 5. Evaluación
    def casos_de(filtro) -> list[dict]:
        out = []
        for f in predicciones:
            r = resultados.get(f["id"])
            if not r or r["gana_local"] is None or not filtro(f):
                continue
            out.append({"p": f["p_local"], "y": r["gana_local"], "pm": f.get("p_mercado_local"),
                        "inicio": parse_t(f["inicio_utc"]), "version": f["version_modelo"]})
        return out

    temporada = {"nhl": hoy.year if hoy.month >= 9 else hoy.year - 1, "nfl": hoy.year if hoy.month >= 8 else hoy.year - 1}
    evaluacion, referencias, cambios = {}, {}, []
    corte = ahora - dt.timedelta(days=cfg["ventana_reciente_dias"])
    for d in cfg["deportes_captura"]:
        if h is not None:
            referencias[d] = tasa_local(h, d, temporada[d])
        base = referencias.get(d, (0.5, 0, "sin datos"))[0]
        casos = casos_de(lambda f, d=d: f["deporte"] == d)
        evaluacion[d] = evaluar(casos, base, veces, rng)
        # Cambios: últimos N días contra lo anterior, solo con muestra suficiente y diferencia fuera del azar.
        rec = [brier(c["p"], c["y"]) for c in casos if c["inicio"] >= corte]
        ant = [brier(c["p"], c["y"]) for c in casos if c["inicio"] < corte]
        if len(rec) >= cfg["cambio_n_min_reciente"] and len(ant) >= cfg["cambio_n_min_previo"]:
            ic = bootstrap_dif_grupos(rec, ant, veces, rng)
            if ic and (ic[0] > 0 or ic[1] < 0):
                sentido = "peor" if ic[0] > 0 else "mejor"
                texto = (f"{NOMBRE[d]}: en los últimos {cfg['ventana_reciente_dias']} días el Brier es {sentido} que antes "
                         f"({num(sum(rec)/len(rec))} contra {num(sum(ant)/len(ant))}; IC 95 % de la diferencia "
                         f"{num(ic[0])} a {num(ic[1])}, {len(rec)} y {len(ant)} casos).")
                cambios.append(texto)
                problema(f"rendimiento:{d}:{sentido}", texto, aviso=(sentido == "peor"))
            else:
                cambios.append(f"{NOMBRE[d]}: sin cambio distinguible del azar entre los últimos "
                               f"{cfg['ventana_reciente_dias']} días y lo anterior.")
        else:
            cambios.append(f"{NOMBRE[d]}: todavía no hay casos suficientes para comparar periodos "
                           f"({len(rec)} recientes y {len(ant)} anteriores; hacen falta {cfg['cambio_n_min_reciente']} y "
                           f"{cfg['cambio_n_min_previo']}).")
        # Versiones del modelo
        vistas = estado.get("versiones_vistas", {}).get(d, [])
        actuales = sorted({f["version_modelo"] for f in predicciones if f["deporte"] == d and f.get("version_modelo")})
        for v in actuales:
            if v not in vistas and vistas:
                cambios.append(f"{NOMBRE[d]}: nueva versión del modelo «{v}». Sus predicciones se evalúan aparte de las anteriores.")
        estado.setdefault("versiones_vistas", {})[d] = actuales

    # Referencia simulada (backtest de la app): nunca se mezcla con lo real.
    simulado = {}
    for d, archivo in (("nhl", "nhl"), ("nfl", "nfl")):
        wf = leer_json(os.path.join(trab, "app", "experiments", "walkforward", f"{archivo}.json"), None)
        if wf and "global" in wf:
            g = wf["global"]
            base = (g.get("baselines") or {}).get("Gana el local") or {}
            simulado[d] = {"generado": wf.get("generado", "")[:10], "version": wf.get("model_version"),
                           "n": g["modelo"]["n"], "brier": g["modelo"]["brier"], "acierto": g["modelo"]["accuracy"],
                           "ece": g["modelo"]["ece"], "brier_local": base.get("brier")}
            ev = evaluacion.get(d, {})
            if ev.get("n", 0) >= cfg["n_orientativo"] and ev.get("brier_ic95") and ev["brier_ic95"][0] > g["modelo"]["brier"] + 0.005:
                texto = (f"{NOMBRE[d]}: el Brier real ({num(ev['brier'])}, IC 95 % desde {num(ev['brier_ic95'][0])}) es peor "
                         f"que el del backtest ({num(g['modelo']['brier'])}). Conviene revisar datos o calibración.")
                cambios.append(texto)
                problema(f"backtest:{d}", texto)

    # --- 6. Avisos: solo los NUEVOS se notifican; los que siguen activos no se repiten.
    activos_antes = estado.get("alertas_activas", {})
    activos = {}
    alertas_nuevas = []
    for p in problemas:
        activos[p["clave"]] = activos_antes.get(p["clave"], {"desde": iso(ahora)}) | {"texto": p["texto"]}
        if p["aviso"] and p["clave"] not in activos_antes:
            alertas_nuevas.append(p["texto"])
    resueltos = [v["texto"] for k, v in activos_antes.items() if k not in activos]
    estado["alertas_activas"] = activos

    # --- 7. Reporte
    total_reg = len(predicciones)
    con_res = sum(1 for f in predicciones if f["id"] in resultados)
    empates = sum(1 for f in predicciones if f["id"] in resultados and resultados[f["id"]]["gana_local"] is None)
    sin_res = total_reg - con_res
    primera = min((parse_t(f["guardada_utc"]) for f in predicciones), default=None)
    L = []
    L.append(f"# Sports Predictor — reporte de calidad del {fecha_larga(hoy)}")
    L.append("")
    L.append(f"Generado {ahora.astimezone(zona).strftime('%Y-%m-%d %H:%M')} (hora de Vancouver) por el agente de calidad. "
             "Solo describe y evalúa: no recomienda apuestas ni importes, y ninguna probabilidad es una garantía.")
    L.append("")
    if alertas_nuevas or resueltos:
        L.append("## Avisos")
        L.append("")
        for t in alertas_nuevas:
            L.append(f"- Nuevo: {t}")
        for t in resueltos:
            L.append(f"- Resuelto: {t}")
        L.append("")
    L.append("## 1. Eventos cubiertos")
    L.append("")
    hace24 = ahora - dt.timedelta(hours=24)
    ultimas24 = [f for f in predicciones if parse_t(f["guardada_utc"]) > hace24]
    por_dep_nuevas = {d: sum(1 for f in ultimas24 if f["deporte"] == d) for d in cfg["deportes_captura"]}
    L.append(f"En las últimas 24 h se guardaron {len(ultimas24)} predicciones nuevas, todas antes del inicio de su partido: "
             + ", ".join(f"{NOMBRE[d]} {k}" for d, k in por_dep_nuevas.items()) + ".")
    L.append(f"El registro tiene {total_reg} predicciones desde {primera.astimezone(zona).date() if primera else hoy}: "
             f"{con_res} con resultado real ({empates} empates, que no se puntúan) y {sin_res} pendientes de jugarse o de resultado.")
    L.append("")
    L.append("| Deporte | Guardadas en 24 h | En el registro | Con resultado | Ventana de captura |")
    L.append("| --- | --- | --- | --- | --- |")
    for d in cfg["deportes_captura"]:
        en_reg = sum(1 for f in predicciones if f["deporte"] == d)
        res_d = sum(1 for f in predicciones if f["deporte"] == d and f["id"] in resultados)
        L.append(f"| {NOMBRE[d]} | {por_dep_nuevas[d]} | {en_reg} | {res_d} | próximas {cfg['ventana_captura_horas']} h |")
    L.append("")
    L.append("Solo se cubren NHL y NFL: sus calendarios vienen en la base publicada. Baloncesto, béisbol, fútbol, tenis y UFC "
             "necesitan ESPN, MLB o The Odds API en vivo, que este agente no usa.")
    L.append("")
    L.append("## 2. Estado de los datos")
    L.append("")
    L.append("| Fuente | Estado |")
    L.append("| --- | --- |")
    for k, v in datos:
        L.append(f"| {k} | {v} |")
    L.append("")
    faltas = []
    for d, items in calidad_faltante.items():
        for t, k in sorted(items.items(), key=lambda x: -x[1])[:3]:
            faltas.append(f"{NOMBRE[d]}: «{t}» en {k} {'partido' if k == 1 else 'partidos'}")
    if faltas:
        L.append("Información que falta en los partidos de la ventana (la app lo marca como DESCONOCIDO, no lo inventa): "
                 + "; ".join(faltas) + ".")
        L.append("")
    errores = [p["texto"] for p in problemas if p["clave"].split(":")[0] in ("fallo", "datos_viejos", "datos", "pendientes", "sin_captura", "integridad", "demo")]
    L.append("Errores: " + ("; ".join(errores) if errores else "ninguno en esta corrida") + ".")
    L.append(f"Descartadas por la regla «antes del inicio»: {descartes['despues_del_inicio']}. "
             f"Ya registradas en corridas anteriores (no se duplican): {descartes['ya_registradas']}.")
    L.append("")
    L.append("## 3. Evaluación contra resultados reales")
    L.append("")
    L.append("Referencia sencilla: dar siempre al local su frecuencia histórica de victoria en las tres temporadas anteriores. "
             "Brier y log loss: cuanto más bajos, mejor. Diferencia de Brier negativa = el modelo mejora la referencia.")
    L.append("")
    L.append("| Deporte | Casos | Acierto (IC 95 %) | Acierto esperado | Brier modelo | Brier referencia | Diferencia (IC 95 %) | Log loss modelo / ref. | ECE |")
    L.append("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    for d in cfg["deportes_captura"]:
        ev = evaluacion[d]
        if ev["n"] == 0:
            L.append(f"| {NOMBRE[d]} | 0 | — | — | — | — | — | — | — |")
            continue
        ic = ev["acierto_ic95"]
        icd = ev["dif_brier_ic95"]
        L.append(f"| {NOMBRE[d]} | {ev['n']} | {pct(ev['acierto'])} ({pct(ic[0],0)}–{pct(ic[1],0)}) | {pct(ev['acierto_esperado'])} | "
                 f"{num(ev['brier'])} | {num(ev['brier_referencia'])} | {num(ev['dif_brier'])} "
                 f"({num(icd[0]) if icd else '—'} a {num(icd[1]) if icd else '—'}) | {num(ev['logloss'])} / {num(ev['logloss_referencia'])} | {num(ev['ece'])} |")
    L.append("")
    for d in cfg["deportes_captura"]:
        ref = referencias.get(d)
        if ref:
            L.append(f"- {NOMBRE[d]}: la referencia usa {pct(ref[0])} de victorias locales ({ref[1]} partidos, {ref[2]}).")
        ev = evaluacion[d]
        if ev["n"]:
            L.append(f"- {NOMBRE[d]}: {etiqueta_n(ev['n'], cfg)}.")
            if ev.get("mercado"):
                mk = ev["mercado"]
                L.append(f"- {NOMBRE[d]}, contra el mercado (líneas de nflverse, {mk["n"]} {"caso" if mk["n"] == 1 else "casos"}): Brier modelo {num(mk['brier_modelo'])}, "
                         f"mercado {num(mk['brier_mercado'])}.")
            if ev["calibracion"]:
                L.append(f"- {NOMBRE[d]}, calibración (prob. del favorito → cuántas veces ganó): "
                         + "; ".join(f"{c['tramo']}: {pct(c['prob_media'],0)} → {pct(c['acierto'],0)} (n={c['n']})" for c in ev["calibracion"]) + ".")
    if all(evaluacion[d]["n"] == 0 for d in cfg["deportes_captura"]):
        L.append("")
        L.append("Todavía no hay predicciones guardadas antes del partido que ya tengan resultado: la evaluación real empieza "
                 "cuando se jueguen los partidos registrados. No se usan predicciones reconstruidas después del partido.")
    L.append("")
    L.append("### Referencia simulada (backtest de la app; no es rendimiento real)")
    L.append("")
    if simulado:
        L.append("| Deporte | Backtest del | Versión | Casos | Acierto | Brier modelo | Brier «gana el local» | ECE |")
        L.append("| --- | --- | --- | --- | --- | --- | --- | --- |")
        for d, s in simulado.items():
            L.append(f"| {NOMBRE[d]} | {s['generado']} | {s['version']} | {s['n']} | {pct(s['acierto'])} | {num(s['brier'])} | "
                     f"{num(s['brier_local'])} | {num(s['ece'])} |")
        L.append("")
        L.append("El backtest reconstruye predicciones fuera de muestra con datos pasados. Sirve para saber qué esperar, "
                 "no para medir lo que el modelo dijo de verdad antes de cada partido.")
    else:
        L.append("No disponible en esta corrida.")
    L.append("")
    L.append("## 4. Incertidumbre y limitaciones")
    L.append("")
    L.append("- Con menos de " + str(cfg["n_minimo"]) + " casos por deporte los números son ruido; hasta " + str(cfg["n_orientativo"])
             + " el intervalo de confianza sigue siendo amplio. Los IC son del 95 % (Wilson para el acierto, bootstrap para el Brier).")
    L.append("- Las rachas no se usan para concluir nada: un cambio solo se señala si la diferencia entre periodos queda fuera del azar con muestra suficiente.")
    L.append("- Cobertura parcial: solo NHL y NFL, y solo partidos que caen en la ventana de una corrida. Un día sin corrida deja esos partidos sin predicción; no se rellenan después.")
    L.append("- Sin cuotas de The Odds API no hay comparación con el mercado en la NHL; en la NFL se usa la línea publicada de nflverse, no el cierre de una casa concreta.")
    L.append("- El acierto del favorito no basta: un 60 % puede ser malo si el modelo decía 70 %. Por eso se miden Brier, log loss y calibración.")
    L.append("")
    L.append("## 5. Cambios y posibles problemas")
    L.append("")
    for t in cambios:
        L.append(f"- {t}")
    if not cambios:
        L.append("- Nada que señalar.")
    L.append("")
    L.append("---")
    L.append(f"Registro verificable: rama `agente-calidad` del repositorio, carpeta `registro/` "
             f"(cadena SHA-256 {'íntegra' if not rotas else 'ROTA'}, última huella {ultimo_hash[:12] or '—'}).")
    md = "\n".join(L) + "\n"

    # --- 8. Qué notificar (sin duplicados: un resumen por día; avisos solo si son nuevos)
    ya_enviado = estado.get("ultimo_resumen_fecha") == hoy.isoformat()
    enviar_resumen = not ya_enviado and not fallo_paso  # un fallo no cuenta como el resumen del día

    # Archivo: el resumen del día no se pisa; un aviso nuevo va en su propio archivo; si no hay nada nuevo, no se escribe.
    if enviar_resumen:
        p_rep = os.path.join(raiz, "reportes", f"{hoy.isoformat()}.md")
    elif alertas_nuevas:
        p_rep = os.path.join(raiz, "reportes", f"{hoy.isoformat()}-aviso-{ahora.astimezone(zona).strftime('%H%M')}.md")
    else:
        p_rep = None
    if p_rep:
        with open(p_rep, "w", encoding="utf-8") as f:
            f.write(md)
        with open(p_rep[:-3] + ".json", "w", encoding="utf-8") as f:
            json.dump({"fecha": hoy.isoformat(), "generado_utc": iso(ahora), "evaluacion": evaluacion, "simulado": simulado,
                       "nuevas": len(nuevas), "registro": total_reg, "con_resultado": con_res, "descartes": descartes,
                       "problemas": problemas}, f, ensure_ascii=False, indent=1, default=str)
    lineas = []
    if alertas_nuevas:
        lineas.append("⚠️ " + alertas_nuevas[0] + (f" (y {len(alertas_nuevas) - 1} aviso más)" if len(alertas_nuevas) > 1 else ""))
    if enviar_resumen:
        ev_txt = ", ".join(f"{NOMBRE[d]} {evaluacion[d]['n']}" for d in cfg["deportes_captura"])
        lineas.append(f"Sports Predictor · {fecha_larga(hoy)}: {len(ultimas24)} predicciones guardadas antes del partido en 24 h; "
                      f"casos evaluados: {ev_txt}. Reporte completo en el documento.")
        estado["ultimo_resumen_fecha"] = hoy.isoformat()
    if not lineas:
        lineas.append("Sin avisos nuevos.")
    estado["ultima_ejecucion"] = {"inicio": a.inicio, "fin": iso(ahora_utc()), "estado": "error" if fallo_paso else "ok"}
    with open(p_estado, "w", encoding="utf-8") as f:
        json.dump(estado, f, ensure_ascii=False, indent=1, sort_keys=True)
    anexar_jsonl(p_ejec, [{"inicio": a.inicio, "fin": iso(ahora_utc()), "estado": "error" if fallo_paso else "ok",
                           "paso": fallo_paso or None, "detalle": fallo_detalle[:300] or None,
                           "predicciones_nuevas": len(nuevas), "resultados_nuevos": len(nuevos_res),
                           "avisos_nuevos": len(alertas_nuevas), "resumen_enviado": enviar_resumen}])
    resumen = {"fecha": hoy.isoformat(), "enviar_resumen": enviar_resumen,
               "actualizar_documento": enviar_resumen or bool(alertas_nuevas),
               "alertas_nuevas": alertas_nuevas, "notificacion": "\n".join(lineas),
               "reporte": os.path.relpath(p_rep, raiz) if p_rep else None,
               # La fila que la tarea añade a la pestaña «Historial» del documento, ya calculada.
               "fila_historial": {"fecha": hoy.isoformat(), "nuevas": len(ultimas24),
                                  "evaluados": " · ".join(f"{NOMBRE[d]} {evaluacion[d]['n']}" for d in cfg["deportes_captura"]),
                                  "avisos": "; ".join(alertas_nuevas) if alertas_nuevas else "ninguno",
                                  "tipo": "resumen" if enviar_resumen else "aviso"}}
    with open(os.path.join(raiz, "salida", "resumen.json"), "w", encoding="utf-8") as f:
        json.dump(resumen, f, ensure_ascii=False, indent=1)
    print(json.dumps(resumen, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
