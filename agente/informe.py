#!/usr/bin/env python3
"""Agente de calidad de Sports Predictor: registro, evaluación y reporte por deporte.

Solo lectura sobre la app. No hace NINGUNA petición de red: lee lo que ejecutar.sh dejó en --trab
(la base publicada, el libro mayor que escribió el servidor y las respuestas de su API).

Escribe, solo añadiendo:
  registro/predicciones.jsonl  una línea por predicción, guardada ANTES del evento, encadenada por
                               SHA-256 (cambiar o borrar una línea vieja rompe la cadena y se avisa)
  registro/resultados.jsonl    el resultado real de cada evento, cuando llega
  registro/ejecuciones.jsonl   una línea por corrida: ok o el paso que falló
y además reportes/AAAA-MM-DD.md (+ .json), estado.json y salida/resumen.json (para el aviso).

Toda cifra del reporte sale de la app (su registro o su API), de la base publicada o de una fórmula
de este archivo. Lo que no existe se escribe «estimación no disponible» o «DESCONOCIDO».
No recomienda apuestas, no calcula importes, no muestra cuotas ni «valor».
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
import re
import sqlite3
import sys
from zoneinfo import ZoneInfo

UTC = dt.timezone.utc
NOMBRE = {"nhl": "Hockey (NHL)", "nfl": "Fútbol americano (NFL)", "football": "Fútbol", "basketball": "Baloncesto (NBA)"}
CORTO = {"nhl": "NHL", "nfl": "NFL", "football": "Fútbol", "basketball": "NBA"}
TABLA_LOG = {"nhl": "nhl_prediction_log", "nfl": "naf_prediction_log"}
CALENDARIO = {"nhl": "sportsdataverse (copia de la API de la NHL)", "nfl": "nflverse",
              "football": "openfootball (solo fecha, sin hora)", "basketball": "hoopR (copia del calendario de ESPN en GitHub)"}
LIGAS = {"epl": "Premier League", "championship": "Championship", "laliga": "LaLiga", "laliga2": "LaLiga 2",
         "bundesliga": "Bundesliga", "bundesliga2": "2. Bundesliga", "seriea": "Serie A", "serieb": "Serie B",
         "ligue1": "Ligue 1", "ligue2": "Ligue 2", "eredivisie": "Eredivisie", "primeira": "Primeira Liga",
         "mls": "MLS", "ligamx": "Liga MX", "brasileirao": "Brasileirão", "argentina": "Liga Argentina",
         "nhl": "NHL", "nfl": "NFL", "nba": "NBA"}
MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"]
DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]


# ---------------------------------------------------------------------------- utilidades
def ahora_utc() -> dt.datetime:
    fijo = os.environ.get("AGENTE_AHORA")  # solo para pruebas
    return dt.datetime.fromisoformat(fijo.replace("Z", "+00:00")) if fijo else dt.datetime.now(UTC)


def iso(t: dt.datetime | None) -> str | None:
    return None if t is None else t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_t(s) -> dt.datetime | None:
    if not s:
        return None
    s = str(s).strip()
    if len(s) == 8 and s.isdigit():
        return dt.datetime(int(s[:4]), int(s[4:6]), int(s[6:]), tzinfo=UTC)
    if len(s) == 10:
        return dt.datetime.fromisoformat(s).replace(tzinfo=UTC)
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(UTC)


def fecha_larga(d: dt.date) -> str:
    return f"{d.day} {MESES[d.month - 1]} {d.year}"


def hora_local(t: dt.datetime, zona) -> str:
    l = t.astimezone(zona)
    return f"{DIAS[l.weekday()]} {l.day} {MESES[l.month - 1]} {l.strftime('%H:%M')}"


def leer_jsonl(ruta: str) -> list[dict]:
    if not os.path.exists(ruta):
        return []
    with open(ruta, encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]


def anexar_jsonl(ruta: str, filas: list[dict]) -> None:
    if filas:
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


def pct(x, dec: int = 0) -> str:
    return "—" if x is None else f"{100 * x:.{dec}f} %".replace(".", ",")


def num(x, dec: int = 3) -> str:
    return "—" if x is None else f"{x:.{dec}f}".replace(".", ",")


def r6(x):
    return None if x is None else round(float(x), 6)


def plural(k: int, uno: str, varios: str) -> str:
    return f"{k} {uno if k == 1 else varios}"


# ---------------------------------------------------------------------------- métricas
def wilson(k: int, n: int, z: float = 1.96):
    if n == 0:
        return None
    ph = k / n
    den = 1 + z * z / n
    c = (ph + z * z / (2 * n)) / den
    m = z * math.sqrt(ph * (1 - ph) / n + z * z / (4 * n * n)) / den
    return max(0.0, c - m), min(1.0, c + m)


def bootstrap_media(v: list[float], veces: int, rng: random.Random):
    n = len(v)
    if n < 2:
        return None
    medias = sorted(sum(v[rng.randrange(n)] for _ in range(n)) / n for _ in range(veces))
    return medias[int(0.025 * veces)], medias[int(0.975 * veces) - 1]


def bootstrap_dif_grupos(a: list[float], b: list[float], veces: int, rng: random.Random):
    if len(a) < 2 or len(b) < 2:
        return None
    d = []
    for _ in range(veces):
        d.append(sum(a[rng.randrange(len(a))] for _ in range(len(a))) / len(a)
                 - sum(b[rng.randrange(len(b))] for _ in range(len(b))) / len(b))
    d.sort()
    return d[int(0.025 * veces)], d[int(0.975 * veces) - 1]


def evaluar_prob(casos: list[dict], veces: int, rng: random.Random) -> dict:
    """casos: {p: lista de probabilidades por resultado, ref: lista de la referencia, y: índice real, pm?: mercado}.
    Brier como en la app: suma sobre resultados ÷ 2 (0 perfecto; reparto uniforme = 0,25 con 2 resultados, 0,333 con 3)."""
    n = len(casos)
    if n == 0:
        return {"n": 0}

    def br(p, y):  # escala de la app: suma sobre resultados ÷ 2 (con dos resultados = Brier clásico)
        return sum((pk - (1 if k == y else 0)) ** 2 for k, pk in enumerate(p)) / 2

    def ll(p, y):
        return -math.log(min(max(p[y], 1e-6), 1))

    b_mod = [br(c["p"], c["y"]) for c in casos]
    b_ref = [br(c["ref"], c["y"]) for c in casos]
    dif = [m - r for m, r in zip(b_mod, b_ref)]
    aciertos = sum(1 for c in casos if max(range(len(c["p"])), key=lambda k: c["p"][k]) == c["y"])
    tramos = [(0.0, 0.45), (0.45, 0.55), (0.55, 0.65), (0.65, 0.75), (0.75, 1.01)]
    cal, ece = [], 0.0
    for lo, hi in tramos:
        g = [c for c in casos if lo <= max(c["p"]) < hi]
        if not g:
            continue
        pm = sum(max(c["p"]) for c in g) / len(g)
        obs = sum(1 for c in g if max(range(len(c["p"])), key=lambda k: c["p"][k]) == c["y"]) / len(g)
        ece += len(g) / n * abs(pm - obs)
        cal.append({"tramo": f"{int(lo * 100)}–{min(int(hi * 100), 100)} %", "n": len(g), "prob_media": pm, "acierto": obs})
    cm = [c for c in casos if c.get("pm")]
    mercado = None
    if cm:
        mercado = {"n": len(cm), "brier_modelo": sum(br(c["p"], c["y"]) for c in cm) / len(cm),
                   "brier_mercado": sum(br(c["pm"], c["y"]) for c in cm) / len(cm)}
    return {"n": n, "aciertos": aciertos, "acierto": aciertos / n, "acierto_ic95": wilson(aciertos, n),
            "acierto_esperado": sum(max(c["p"]) for c in casos) / n,
            "brier": sum(b_mod) / n, "brier_ic95": bootstrap_media(b_mod, veces, rng), "brier_referencia": sum(b_ref) / n,
            "logloss": sum(ll(c["p"], c["y"]) for c in casos) / n, "logloss_referencia": sum(ll(c["ref"], c["y"]) for c in casos) / n,
            "dif_brier": sum(dif) / n, "dif_brier_ic95": bootstrap_media(dif, veces, rng), "ece": ece, "calibracion": cal,
            "mercado": mercado}


def evaluar_num(casos: list[tuple[float, float, float]], veces: int, rng: random.Random) -> dict:
    """casos: (estimado, real, referencia). MAE = error absoluto medio; sesgo = media de (estimado − real)."""
    n = len(casos)
    if n == 0:
        return {"n": 0}
    e_mod = [abs(e - r) for e, r, _ in casos]
    e_ref = [abs(f - r) for _, r, f in casos]
    return {"n": n, "mae": sum(e_mod) / n, "mae_referencia": sum(e_ref) / n,
            "sesgo": sum(e - r for e, r, _ in casos) / n,
            "dif_mae_ic95": bootstrap_media([m - f for m, f in zip(e_mod, e_ref)], veces, rng)}


def etiqueta_n(n: int, cfg: dict) -> str:
    if n < cfg["n_minimo"]:
        return f"muy pocos casos (menos de {cfg['n_minimo']}): no permite conclusiones"
    if n < cfg["n_orientativo"]:
        return f"orientativo (menos de {cfg['n_orientativo']}): margen de error amplio"
    return "muestra suficiente para una lectura estable"


# ---------------------------------------------------------------------------- datos
def abrir_ro(ruta: str):
    if not os.path.exists(ruta):
        return None
    c = sqlite3.connect(f"file:{ruta}?mode=ro", uri=True)
    c.row_factory = sqlite3.Row
    return c


def referencias(h: sqlite3.Connection, hoy: dt.date) -> dict:
    """Referencias sencillas, de las 3 temporadas anteriores a la actual (no miran el período evaluado)."""
    ref = {}
    t_nhl = hoy.year if hoy.month >= 9 else hoy.year - 1
    t_nfl = hoy.year if hoy.month >= 8 else hoy.year - 1
    r = h.execute("SELECT AVG(home_goals > away_goals), AVG(home_goals + away_goals), COUNT(*) FROM nhl_games "
                  "WHERE home_goals IS NOT NULL AND home_goals != away_goals AND CAST(game_type AS TEXT) = '2' "
                  "AND season >= ? AND season < ?", (t_nhl - 3, t_nhl)).fetchone()
    ref["nhl"] = {"local": r[0] or 0.5, "total": r[1], "n": r[2], "periodo": f"temporadas {t_nhl - 3}–{t_nhl - 1}"}
    r = h.execute("SELECT AVG(home_points > away_points), AVG(home_points - away_points), AVG(home_points + away_points), COUNT(*) "
                  "FROM naf_games WHERE home_points IS NOT NULL AND home_points != away_points AND playoff = 0 "
                  "AND season >= ? AND season < ?", (t_nfl - 3, t_nfl)).fetchone()
    ref["nfl"] = {"local": r[0] or 0.5, "margen": r[1], "total": r[2], "n": r[3], "periodo": f"temporadas {t_nfl - 3}–{t_nfl - 1}"}
    t_bb = h.execute("SELECT MAX(season) FROM bb_games WHERE league = 'nba' AND home_pts IS NOT NULL").fetchone()[0] or hoy.year
    r = h.execute("SELECT AVG(home_pts > away_pts), AVG(home_pts - away_pts), AVG(home_pts + away_pts), COUNT(*) FROM bb_games "
                  "WHERE league = 'nba' AND home_pts IS NOT NULL AND is_playoff = 0 AND season >= ? AND season < ?",
                  (t_bb - 3, t_bb)).fetchone()
    ref["basketball"] = {"local": r[0] or 0.5, "margen": r[1], "total": r[2], "n": r[3], "periodo": f"temporadas {t_bb - 3}–{t_bb - 1}"}
    ref["football"] = {}
    for liga, maxt in h.execute("SELECT league, MAX(season) FROM fb_matches WHERE home_goals IS NOT NULL GROUP BY league"):
        r = h.execute("SELECT AVG(result = 'H'), AVG(result = 'D'), AVG(result = 'A'), AVG(home_goals + away_goals), COUNT(*) "
                      "FROM fb_matches WHERE league = ? AND home_goals IS NOT NULL AND season >= ? AND season < ?",
                      (liga, maxt - 3, maxt)).fetchone()
        if r[4]:
            ref["football"][liga] = {"hda": [r[0], r[1], r[2]], "total": r[3], "n": r[4],
                                     "periodo": f"temporadas {maxt - 3}–{maxt - 1}"}
    return ref


def resultado(h: sqlite3.Connection, f: dict):
    """(índice del resultado real, marcador «visitante-local», id del partido, cifras reales) o None si no hay."""
    partes = f["id"].split("|")
    if f["deporte"] == "nhl":
        dia = dt.date.fromisoformat(partes[1])
        r = h.execute("SELECT id, home_goals g_l, away_goals g_v FROM nhl_games WHERE home_id = ? AND away_id = ? "
                      "AND game_date BETWEEN ? AND ? AND home_goals IS NOT NULL ORDER BY game_date LIMIT 1",
                      (f["id_local"], f["id_visitante"], str(dia - dt.timedelta(days=1)), str(dia + dt.timedelta(days=1)))).fetchone()
    elif f["deporte"] == "nfl":
        r = h.execute("SELECT id, home_points g_l, away_points g_v FROM naf_games WHERE season = ? AND week = ? AND home_id = ? "
                      "AND away_id = ? AND home_points IS NOT NULL LIMIT 1",
                      (int(partes[1]), int(partes[2]), f["id_local"], f["id_visitante"])).fetchone()
    elif f["deporte"] == "basketball":
        dia = parse_t(f["inicio_utc"]).date()
        r = h.execute("SELECT id, home_pts g_l, away_pts g_v FROM bb_games WHERE league = 'nba' AND home_id = ? AND away_id = ? "
                      "AND game_date BETWEEN ? AND ? AND home_pts IS NOT NULL LIMIT 1",
                      (f["id_local"], f["id_visitante"], (dia - dt.timedelta(days=1)).strftime("%Y%m%d"),
                       (dia + dt.timedelta(days=1)).strftime("%Y%m%d"))).fetchone()
    else:
        dia = dt.date.fromisoformat(f["fecha_local"]) if f.get("fecha_local") else parse_t(f["inicio_utc"]).date()
        r = h.execute("SELECT id, home_goals g_l, away_goals g_v FROM fb_matches WHERE league = ? AND home_id = ? AND away_id = ? "
                      "AND match_date BETWEEN ? AND ? AND home_goals IS NOT NULL LIMIT 1",
                      (f["competicion_id"], f["id_local"], f["id_visitante"],
                       (dia - dt.timedelta(days=1)).strftime("%Y%m%d"), (dia + dt.timedelta(days=1)).strftime("%Y%m%d"))).fetchone()
    if not r:
        return None
    gl, gv = r["g_l"], r["g_v"]
    if f["deporte"] == "football":
        y = 0 if gl > gv else (1 if gl == gv else 2)   # local, empate, visitante
    else:
        y = None if gl == gv else (0 if gl > gv else 1)  # local, visitante (empate NFL: no se puntúa)
    return y, f"{gv}-{gl}", str(r["id"]), {"local": gl, "visitante": gv}


def faltantes_de(item: dict) -> list[str]:
    out = []
    for it in ((item.get("confianza") or {}).get("calidadDatos") or {}).get("items", []):
        if it.get("estado") in ("desconocido", "aviso", "falta"):
            t = it.get("texto", "")
            if t.lower().startswith("cuotas"):
                continue  # este agente no usa cuotas
            out.append(t.split(":")[0].split("(")[0].strip())
    return out


def intervalo_de(item: dict):
    inc = (item.get("confianza") or {}).get("incertidumbre") or {}
    rango = inc.get("rango") or {}
    if rango.get("bajo") is None or rango.get("alto") is None:
        return None
    return {"bajo": r6(rango["bajo"]), "alto": r6(rango["alto"]), "sentido": "±1σ de la probabilidad del favorito (cálculo de la app)"}


def mercados_de(deporte: str, pr: dict) -> dict:
    """Lo que el modelo de la app calcula además del ganador. Solo líneas propias del modelo, nunca de casas."""
    m = {}
    if deporte == "nhl":
        sc = (pr.get("scorelines") or [None])[0]
        if sc:
            m["marcador"] = {"local": sc.get("home"), "visitante": sc.get("away"), "prob": r6(sc.get("probability"))}
        t = pr.get("total") or {}
        if t.get("line") is not None and not t.get("fromMarket"):
            m["total"] = {"linea": t["line"], "mas": r6(t.get("over")), "menos": r6(t.get("under"))}
    elif deporte == "football":
        g = pr.get("goals") or {}
        sc = (g.get("scorelines") or [None])[0]
        if sc:
            m["marcador"] = {"local": sc.get("home"), "visitante": sc.get("away"), "prob": r6(sc.get("probability"))}
        if g.get("over25") is not None:
            m["total"] = {"linea": 2.5, "mas": r6(g["over25"]), "menos": r6(g.get("under25", 1 - g["over25"]))}
        if g.get("bothScore") is not None:
            m["ambos_marcan"] = r6(g["bothScore"])
    elif deporte == "basketball":
        dist = (pr.get("projection") or {}).get("distribution") or {}
        if dist.get("totalLine") is not None:
            m["total"] = {"linea": dist["totalLine"], "mas": r6(dist.get("over")), "menos": r6(dist.get("under"))}
    return m


def factores_de(pr: dict, unidad: str) -> list[dict]:
    """Los factores que el propio modelo dice haber usado (reasoning.factors), con su peso a favor del local."""
    out = []
    for x in ((pr or {}).get("reasoning") or {}).get("factors") or []:
        if x.get("label") and x.get("pointsForHome") is not None:
            out.append({"etiqueta": x["label"], "valor": r6(x["pointsForHome"]), "unidad": unidad})
    return out


# Cómo obtiene la app la banda que acompaña a la probabilidad principal (según su propio código).
_COBERTURA = ("No es un intervalo de confianza validado: la app indica que no equivale al 95 % y que, con supuestos "
              "normales, cubriría alrededor del 68 %; esa cobertura no se ha comprobado con resultados.")
METODO_BANDA = {
    "basketball": ("Banda de la app: la probabilidad del local ± el ruido supuesto del Elo de los dos equipos (mayor con "
                   "pocos partidos o mucho tiempo sin jugar), pasado a probabilidad con la curva Elo y con tope de 25 puntos. "
                   "La escala del ruido está fijada a mano y el código la describe como heurística. Su cobertura no está "
                   "definida ni comprobada con resultados."),
    "nhl": ("Banda de la app: ±1 desviación del ruido supuesto de los ratings Elo, combinado con el error histórico de "
            "calibración de ese tramo de probabilidad cuando el backtest tiene 300 casos o más. La constante del ruido se "
            "fijó a juicio, no se midió (lo dice el código de la app). " + _COBERTURA),
    "nfl": ("Banda de la app: ±1 desviación del ruido supuesto de los ratings Elo, combinado con el error histórico de "
            "calibración de ese tramo de probabilidad cuando el backtest tiene 300 casos o más. La constante del ruido se "
            "ajustó para que, con historial completo, la banda iguale la distancia típica del modelo a la línea de cierre "
            "(7,3 puntos). " + _COBERTURA),
}


def intervalo_mas_probable(iv, ps):
    """La app da el rango de UNA probabilidad (en la NBA, la del local; en NHL y NFL, la del favorito).
    Se identifica cuál por la que queda dentro del rango y se expresa para el resultado más probable."""
    if not iv or iv.get("bajo") is None or iv.get("alto") is None:
        return None
    pl, _, pvis = (ps + [None, None, None])[:3]
    if pl is None or pvis is None or ps[1] is not None:
        return None  # solo deportes de dos resultados
    lo, hi = iv["bajo"], iv["alto"]
    if lo <= pl <= hi:
        medido = 0
    elif lo <= pvis <= hi:
        medido = 2
    else:
        return None  # no se sabe a qué probabilidad corresponde: mejor no mostrarlo
    mas_prob = 0 if pl >= pvis else 2
    if medido == mas_prob:
        return {"bajo": lo, "alto": hi}
    return {"bajo": r6(1 - hi), "alto": r6(1 - lo)}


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
    deportes = cfg["deportes_captura"]
    for d in ("registro", "reportes", "salida"):
        os.makedirs(os.path.join(raiz, d), exist_ok=True)
    p_pred = os.path.join(raiz, "registro", "predicciones.jsonl")
    p_res = os.path.join(raiz, "registro", "resultados.jsonl")
    p_ejec = os.path.join(raiz, "registro", "ejecuciones.jsonl")
    p_estado = os.path.join(raiz, "estado.json")
    estado = leer_json(p_estado, {})
    problemas: list[dict] = []

    def problema(clave: str, texto: str, aviso: bool = True):
        problemas.append({"clave": clave, "texto": texto, "aviso": aviso})

    fallo_paso = a.fallo_paso.strip()
    lineas_err = [l.strip() for l in a.fallo_detalle.splitlines() if l.strip()]
    fallo_detalle = " ".join((lineas_err[-1] if lineas_err else "").split())
    if fallo_paso:
        problema(f"fallo:{fallo_paso}", f"La corrida falló en el paso «{fallo_paso}»: {fallo_detalle[:200]}")

    # --- 1. Integridad del registro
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
    api = {os.path.basename(n)[:-5]: leer_json(n, None) for n in glob.glob(os.path.join(trab, "api", "*.json"))}
    versiones = api.get("api_versions") or {}
    sha_base = open(os.path.join(trab, "sha256")).read().strip() if os.path.exists(os.path.join(trab, "sha256")) else None
    # Cuándo actualizó la app los datos de cada deporte (meta de la base publicada): se guarda con cada predicción nueva.
    CLAVE_ACT = {"nhl": "nhl:updatedAt", "nfl": "naf:updatedAt", "basketball": "bb_updated_at", "football": "fb_updated_at"}
    meta_act: dict = {}
    if h is not None:
        try:
            meta_act = {r[0]: r[1] for r in h.execute("SELECT key, value FROM meta WHERE key IN (?, ?, ?, ?, 'updated_at')",
                                                     tuple(CLAVE_ACT.values())).fetchall()}
        except sqlite3.Error:
            pass
    # Estado del flujo «Datos» de la app en GitHub (lo baja ejecutar.sh con una sola consulta a la API pública).
    flujo_datos = None
    corridas_gh = (leer_json(os.path.join(trab, "github_datos.json"), None) or {}).get("workflow_runs") or []
    if corridas_gh:
        def _c(r):
            return {"inicio": r.get("run_started_at") or r.get("created_at"), "fin": r.get("updated_at"),
                    "estado": r.get("status"), "conclusion": r.get("conclusion"), "evento": r.get("event")}
        exitos = [r for r in corridas_gh if r.get("conclusion") == "success"]
        i_ok = corridas_gh.index(exitos[0]) if exitos else len(corridas_gh)
        flujo_datos = {"ultima": _c(corridas_gh[0]), "ultima_correcta": _c(exitos[0]) if exitos else None,
                       "fallidas_despues": sum(1 for r in corridas_gh[:i_ok] if r.get("conclusion") not in (None, "success")),
                       "recientes": [_c(r) for r in corridas_gh[:5]], "consultado": iso(ahora)}
    # Programación real del flujo «Datos», leída del propio workflow de la app (rama clonada en esta corrida).
    # Solo se usa si es una hora fija diaria («M H * * *»); GitHub puede arrancarlo más tarde.
    programa = None
    try:
        with open(os.path.join(trab, "app", ".github", "workflows", "data.yml"), encoding="utf-8") as f_:
            m_ = re.search(r"cron:\s*['\"](\d{1,2}) (\d{1,2}) \* \* \*['\"]", f_.read())
        if m_:
            programa = {"cron": f"{m_.group(1)} {m_.group(2)} * * *", "hora_utc": f"{int(m_.group(2)):02d}:{int(m_.group(1)):02d}"}
            prox = ahora.replace(hour=int(m_.group(2)), minute=int(m_.group(1)), second=0, microsecond=0)
            programa["proxima_utc"] = iso(prox if prox > ahora else prox + dt.timedelta(days=1))
    except (OSError, ValueError):
        programa = None
    if flujo_datos is not None or programa:
        flujo_datos = {**(flujo_datos or {}), "programa": programa}
    # Modo de prueba o de publicación manual: calcula todo pero no añade nada al registro (lo que tocaría guardar sale como previa).
    sin_registro = os.environ.get("AGENTE_SIN_REGISTRO") == "1"
    meta = api.get("api_meta") or {}
    demo_global = bool(meta.get("demoFixtures"))
    if demo_global:
        problema("demo:activo", "La app respondió con datos demo activados: no se guardó ninguna predicción.")
    errores_consulta = api.get("errores_consulta") or []
    for e in errores_consulta:
        problema(f"consulta:{e.get('ruta')}", f"La app no respondió a {e.get('ruta')}: cobertura parcial en esta corrida.")

    limite = ahora + dt.timedelta(hours=cfg["ventana_captura_horas"])
    # La página mira más lejos que la captura: lo que cae entre las 36 h y los 7 días es una PREVIA
    # (cálculo de esta corrida, no se guarda en el registro; la oficial se guarda dentro de las 36 h).
    limite_pag = ahora + dt.timedelta(hours=max(cfg["ventana_captura_horas"], cfg.get("horizonte_pagina_horas", 168)))
    margen = dt.timedelta(minutes=cfg["margen_minutos_antes_inicio"])
    nuevas: list[dict] = []
    previas: list[dict] = []
    claves_previas: set = set()
    sin_modelo: list[dict] = []  # partidos reales de competiciones que la app no modela
    descartes = {"despues_del_inicio": 0, "demo": 0, "ya_registradas": 0}
    sin_datos: list[dict] = []  # eventos del período sin predicción, con el motivo

    def agregar(fila: dict):
        nonlocal ultimo_hash
        fila["n"] = len(predicciones) + len(nuevas) + 1
        fila["tipo"] = "real"
        fila["datos_actualizados_utc"] = meta_act.get(CLAVE_ACT.get(fila.get("deporte"), ""))
        fila["base_sha256"] = sha_base
        fila["rama_app"] = cfg["rama_app"]
        fila["hash_previo"] = ultimo_hash
        fila["hash"] = huella(ultimo_hash, fila)
        ultimo_hash = fila["hash"]
        nuevas.append(fila)
        ya.add(fila["id"])

    def colocar(fila: dict, oficial: bool):
        """Dentro de la ventana de captura → registro; más allá → previa (solo para la página)."""
        if oficial and not sin_registro:
            agregar(fila)
        elif fila["id"] not in claves_previas:
            fila["tipo"] = "previa"
            previas.append(fila)
            claves_previas.add(fila["id"])

    # --- 2. Captura NHL y NFL: lo que la app registró en su libro mayor antes del inicio.
    proximos = {d: {} for d in ("nhl", "nfl")}
    for d in ("nhl", "nfl"):
        for it in api.get(f"api_{d}_games_upcoming") or []:
            k = (it.get("confianza") or {}).get("matchKey")
            if k:
                proximos[d][k] = it
    puede_capturar = ledger is not None and not fallo_paso and not demo_global
    for d in [x for x in ("nhl", "nfl") if x in deportes]:
        if not puede_capturar:
            break
        for r in ledger.execute(f"SELECT * FROM {TABLA_LOG[d]} ORDER BY commence_time, match_key").fetchall():
            ini, pred = parse_t(r["commence_time"]), parse_t(r["predicted_at"])
            if not ini or not pred or not (ahora + margen < ini <= limite_pag):
                continue
            oficial = ini <= limite
            if pred >= ini:
                descartes["despues_del_inicio"] += oficial
                continue
            it = proximos[d].get(r["match_key"], {})
            if "demo" in str((it.get("game") or {}).get("source", "")).lower():
                descartes["demo"] += oficial
                continue
            if r["match_key"] in ya or r["match_key"] in claves_previas:
                descartes["ya_registradas"] += oficial and r["match_key"] in ya
                continue
            cols = r.keys()
            p_l = r["shown_home"] if "shown_home" in cols and r["shown_home"] is not None else r["prob_home"]
            pr = it.get("prediction") or {}
            tm = it.get("teams") or pr.get("teams") or {}
            ctx = {}
            for lado in ("home", "away"):
                t = tm.get(lado) or {}
                ctx[lado] = {k: t.get(k) for k in ("elo", "eloRank", "goalsFor", "goalsAgainst", "pf", "pa", "lastDate", "record") if t.get(k) is not None}
            extras = {}
            if d == "nhl":
                reg = pr.get("regulation") or {}
                gl = pr.get("goals") or {}
                extras = {"goles_local": r6(r["expected_home_goals"]), "goles_visitante": r6(r["expected_away_goals"]),
                          "goles_a_60_min": True,
                          # total del acta según la app: la prórroga o la tanda suman un gol
                          "goles_total": r6(gl.get("total")) if gl.get("total") is not None else None,
                          "p60_local": r6(reg.get("home")), "p60_empate": r6(reg.get("draw", r["prob_draw60"])),
                          "p60_visitante": r6(reg.get("away")), "mercados": mercados_de("nhl", pr),
                          "factores": factores_de(pr, "puntos Elo")}
            else:
                pts = pr.get("points") or {}
                qb = pr.get("quarterbacks") or {}
                extras = {"puntos_local": r6(pts.get("home")), "puntos_visitante": r6(pts.get("away")),
                          "margen_local": r6(r["expected_margin"]), "total": r6(r["expected_total"]),
                          "factores": factores_de(pr, "puntos"),
                          "qb_local": (qb.get("home") or {}).get("name"), "qb_visitante": (qb.get("away") or {}).get("name"),
                          "qb_supuestos": bool((qb.get("home") or {}).get("assumed") or (qb.get("away") or {}).get("assumed"))}
            colocar({
                "id": r["match_key"], "deporte": d, "competicion_id": d, "competicion": LIGAS[d],
                "evento": f"{r['away_name']} @ {r['home_name']}", "local": r["home_name"], "visitante": r["away_name"],
                "id_local": r["home_id"], "id_visitante": r["away_id"],
                "inicio_utc": iso(ini), "hora_conocida": True, "predicha_utc": iso(pred), "guardada_utc": iso(ahora),
                "resultados_posibles": ["local", "visitante"],
                "p_local": r6(p_l), "p_visitante": r6(1 - p_l), "p_empate": None, "p_local_cruda": r6(r["prob_home"]),
                "p_mercado_local": r6(r["market_prob_home"]),
                "fuente_mercado": "líneas publicadas de nflverse (no The Odds API)" if d == "nfl" and r["market_prob_home"] is not None else None,
                "extras": extras, "contexto": ctx, "faltantes": faltantes_de(it), "intervalo": intervalo_de(it),
                "fiabilidad": r["reliability"],
                "version_modelo": r["model_version"], "version_config": r["model_config_version"],
                "version_calibracion": r["calibration_version"], "version_datos": r["data_version"], "commit_app": r["git_commit"],
                "fuente_prediccion": f"registro de la app ({TABLA_LOG[d]})", "fuente_calendario": CALENDARIO[d],
                "calendario_actualizado": (it.get("game") or {}).get("updated_at"),
            }, oficial)
        # Partidos del período sin predicción guardada.
        for k, it in proximos[d].items():
            ini = parse_t((it.get("game") or {}).get("commence_time"))
            if ini and ahora + margen < ini <= limite and k not in ya:
                g = it.get("game") or {}
                sin_datos.append({"deporte": d, "evento": f"{g.get('away_name')} @ {g.get('home_name')}", "inicio": ini,
                                  "motivo": "la app no registró su predicción antes del inicio"})

    # --- 3. Fútbol: calendario investigado (ESPN, día y hora exactos) + cálculo de la app.
    # Solo se registra lo que tiene hora exacta y empieza dentro de la ventana de captura. Con la fecha
    # nominal de openfootball (la jornada entera en un mismo día) nunca se registra: el partido real
    # puede jugarse uno o dos días antes y la predicción quedaría guardada después del evento.
    v_fut = versiones.get("futbol") or {}
    hora_calendario: dict = {}  # clave → inicio exacto, para mostrar la hora de filas antiguas guardadas sin ella
    if "football" in deportes and not fallo_paso and not demo_global:
        for it in api.get("futbol_predicciones") or []:
            ini = parse_t(it.get("inicio")) if it.get("inicio") else None
            if it.get("sin_modelo"):
                sin_modelo.append({"id": f"football|{it.get('liga_espn')}|{it.get('id_espn')}", "deporte": "football",
                                   "competicion": it["sin_modelo"], "local": it.get("local_nombre"),
                                   "visitante": it.get("visitante_nombre"), "inicio_utc": iso(ini),
                                   "fuente_calendario": it.get("fuente_calendario"),
                                   "calendario_actualizado": it.get("calendario_actualizado"),
                                   "estado_espn": it.get("estado_espn")})
                continue
            liga = it.get("liga")
            fecha = ini.date().isoformat() if ini else it.get("fecha")
            clave = f"football|{liga}|{fecha}|{it.get('visitante')}|{it.get('local')}"
            if ini:
                hora_calendario[clave] = iso(ini)
            oficial = bool(ini) and not it.get("aprox") and ini <= limite and it.get("estado_espn") not in (
                "STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_SUSPENDED", "STATUS_ABANDONED")
            if clave in ya or clave in claves_previas:
                descartes["ya_registradas"] += oficial and clave in ya
                continue
            pr = it.get("prediccion")
            nombre_ev = f"{it.get('visitante_nombre') or it.get('visitante')} @ {it.get('local_nombre') or it.get('local')} ({LIGAS.get(liga, liga)})"
            if not pr:
                if ini and ini <= limite:
                    sin_datos.append({"deporte": "football", "evento": nombre_ev, "inicio": ini or parse_t(it.get("fecha")),
                                      "motivo": it.get("omitido", "sin predicción")})
                continue
            fin = pr.get("final") or pr.get("model") or {}
            if fin.get("home") is None:
                sin_datos.append({"deporte": "football", "evento": nombre_ev, "inicio": ini or parse_t(it.get("fecha")),
                                  "motivo": "la app no devolvió probabilidades"})
                continue
            pred_t = parse_t(it.get("pedida_utc"))
            if ini and (not pred_t or pred_t >= ini):
                descartes["despues_del_inicio"] += oficial
                continue
            tm = pr.get("teams") or {}
            ctx = {lado: {k: (tm.get(lado) or {}).get(k) for k in ("elo", "eloRank", "record", "last5")
                          if (tm.get(lado) or {}).get(k) is not None} for lado in ("home", "away")}
            go = pr.get("goals") or {}
            h2h = pr.get("h2h") or {}
            ctx["h2h"] = {k: h2h.get(k) for k in ("total", "homeWins", "draws", "awayWins")} if h2h else None
            falt = []
            if it.get("aprox"):
                falt.append("Día y hora exactos: la fuente solo trae la fecha nominal de la jornada")
            if liga != "epl":
                falt.append("Alineaciones y bajas: sin datos de plantilla en esta liga")
            colocar({
                "id": clave, "deporte": "football", "competicion_id": liga, "competicion": LIGAS.get(liga, liga),
                "evento": f"{(tm.get('away') or {}).get('name', it['visitante'])} @ {(tm.get('home') or {}).get('name', it['local'])}",
                "local": (tm.get("home") or {}).get("name", it["local"]), "visitante": (tm.get("away") or {}).get("name", it["visitante"]),
                "id_local": it["local"], "id_visitante": it["visitante"], "id_espn": it.get("id_espn"),
                "inicio_utc": iso(ini), "fecha_local": ini.date().isoformat() if ini else it.get("fecha"), "hora_conocida": bool(ini),
                "fecha_aproximada": bool(it.get("aprox")),
                "predicha_utc": it.get("pedida_utc"), "guardada_utc": iso(ahora),
                "resultados_posibles": ["local", "empate", "visitante"],
                "p_local": r6(fin.get("home")), "p_empate": r6(fin.get("draw")), "p_visitante": r6(fin.get("away")),
                "p_cruda": {k: r6(v) for k, v in (pr.get("model") or {}).items()},
                "p_mercado_local": None, "fuente_mercado": None,
                "extras": {"goles_local": r6(go.get("expectedHome")), "goles_visitante": r6(go.get("expectedAway")),
                           "goles_total": r6(go.get("expectedTotal")), "mercados": mercados_de("football", pr),
                           "factores": factores_de(pr, "puntos Elo")},
                "contexto": ctx, "faltantes": falt, "intervalo": None,
                "fiabilidad": (pr.get("reliability") or {}).get("level"),
                "version_modelo": v_fut.get("model_version"), "version_config": v_fut.get("model_config_version"),
                "version_calibracion": v_fut.get("calibration_version"), "version_datos": v_fut.get("data_version"),
                "commit_app": v_fut.get("git_commit"),
                "fuente_prediccion": "cálculo de la app: POST /api/football/predict (la app no lo registra por sí misma)",
                "fuente_calendario": it.get("fuente_calendario") or CALENDARIO["football"],
                "calendario_actualizado": it.get("calendario_actualizado"),
            }, oficial)
    # --- 3b. Captura NBA: calendario hoopR + cálculo de la app (POST /api/basketball/predict).
    v_bb = versiones.get("baloncesto") or {}
    if "basketball" in deportes and not fallo_paso and not demo_global:
        for it in api.get("nba_predicciones") or []:
            ini = parse_t(it.get("inicio"))
            clave = f"basketball|nba|{(ini or ahora).date().isoformat()}|{it.get('visitante')}|{it.get('local')}"
            oficial = bool(ini) and ini <= limite
            if clave in ya or clave in claves_previas:
                descartes["ya_registradas"] += oficial and clave in ya
                continue
            pr = it.get("prediccion")
            md = (pr or {}).get("model") or {}
            if not pr or md.get("probHome") is None:
                if ini and ini > limite:
                    continue
                sin_datos.append({"deporte": "basketball", "evento": f"{it.get('visitante_nombre')} @ {it.get('local_nombre')}",
                                  "inicio": ini, "motivo": it.get("omitido", "la app no devolvió probabilidades")})
                continue
            pred_t = parse_t(it.get("pedida_utc"))
            if not ini or not pred_t or pred_t >= ini:
                descartes["despues_del_inicio"] += oficial
                continue
            pj = pr.get("projection") or {}
            tm = pr.get("teams") or {}
            ctx = {lado: {k: (tm.get(lado) or {}).get(k) for k in ("elo", "eloRank", "record", "last5", "lastDate")
                          if (tm.get(lado) or {}).get(k) is not None} for lado in ("home", "away")}
            rg = (pr.get("reliability") or {}).get("range") or {}
            colocar({
                "id": clave, "deporte": "basketball", "competicion_id": "nba", "competicion": "NBA",
                "evento": f"{it.get('visitante_nombre')} @ {it.get('local_nombre')}",
                "local": it.get("local_nombre"), "visitante": it.get("visitante_nombre"),
                "id_local": it.get("local"), "id_visitante": it.get("visitante"), "id_espn": it.get("id_espn"),
                "abr_local": it.get("abr_local"), "abr_visitante": it.get("abr_visitante"),
                "inicio_utc": iso(ini), "hora_conocida": True, "predicha_utc": iso(pred_t), "guardada_utc": iso(ahora),
                "resultados_posibles": ["local", "visitante"],
                "p_local": r6(md["probHome"]), "p_visitante": r6(md.get("probAway", 1 - md["probHome"])), "p_empate": None,
                "p_mercado_local": None, "fuente_mercado": None,
                "extras": {"puntos_local": r6(pj.get("home")), "puntos_visitante": r6(pj.get("away")),
                           "total": r6(pj.get("total")), "margen_local": r6(pj.get("margin")),
                           "sigma_total": r6((pj.get("distribution") or {}).get("totalSigma")),
                           "sigma_margen": r6((pj.get("distribution") or {}).get("marginSigma")),
                           "mercados": mercados_de("basketball", pr), "factores": factores_de(pr, "puntos Elo")},
                "contexto": ctx, "faltantes": ["Lesiones y descansos: la app no los conoce"],
                "intervalo": ({"bajo": r6(rg["low"]), "alto": r6(rg["high"]), "sentido": "rango de la probabilidad del local (cálculo de la app)"}
                              if rg.get("low") is not None else None),
                "fiabilidad": (pr.get("reliability") or {}).get("level"),
                "version_modelo": v_bb.get("model_version"), "version_config": v_bb.get("model_config_version"),
                "version_calibracion": v_bb.get("calibration_version"), "version_datos": v_bb.get("data_version"),
                "commit_app": v_bb.get("git_commit"),
                "fuente_prediccion": "cálculo de la app: POST /api/basketball/predict (la app no lo registra por sí misma)",
                "fuente_calendario": CALENDARIO["basketball"], "calendario_actualizado": None,
            }, oficial)
    anexar_jsonl(p_pred, nuevas)
    predicciones += nuevas

    # --- 4. Resultados reales, aplazados y pendientes
    resultados = {r["id"]: r for r in leer_jsonl(p_res)}
    nuevos_res, sin_resultado = [], []

    def inicio_de(f):
        return parse_t(f.get("inicio_utc")) or parse_t(f.get("fecha_local"))

    en_calendario = set()
    if h is not None:
        for r in h.execute("SELECT league, fixture_date, home_id, away_id FROM remaining_fixtures WHERE sport = 'football'"):
            en_calendario.add(f"football|{r[0]}|{r[1][:4]}-{r[1][4:6]}-{r[1][6:]}|{r[3]}|{r[2]}")
        for f in predicciones:
            if f["id"] in resultados:
                # Resultado ya anotado: si la fuente lo corrige, se añade una línea de corrección (nunca se reescribe la
                # original) y la evaluación usa la última. Si la fuente deja de tenerlo, se conserva el anotado.
                previo = resultados[f["id"]]
                res = resultado(h, f)
                if res and previo.get("cifras") and res[3] != previo["cifras"]:
                    y, marcador, id_p, cifras = res
                    nuevos_res.append({"id": f["id"], "deporte": f["deporte"], "resultado": y,
                                       "gana_local": None if y is None else int(y == 0), "marcador_visitante_local": marcador,
                                       "cifras": cifras, "id_partido": id_p, "fuente": "base publicada data-latest",
                                       "base_sha256": sha_base, "anotado_utc": iso(ahora), "tipo": "correccion",
                                       "cifras_anteriores": previo["cifras"], "anotado_anterior_utc": previo.get("anotado_utc")})
                    problema(f"resultado_corregido:{f['id']}",
                             f"La fuente corrigió el resultado de {f.get('evento', f['id'])}: "
                             f"{previo['cifras']['local']}-{previo['cifras']['visitante']} → {cifras['local']}-{cifras['visitante']} (local-visitante).")
                continue
            ini = inicio_de(f)
            if ini is None:
                continue
            if ini > ahora:
                fuera = ((f["deporte"] in ("nhl", "nfl") and proximos[f["deporte"]] and f["id"] not in proximos[f["deporte"]])
                         or (f["deporte"] == "football" and en_calendario and f["id"] not in en_calendario))
                if fuera:
                    sin_resultado.append({"f": f, "estado": "ya no figura en el calendario (posible aplazamiento o cambio de fecha)"})
                continue
            res = resultado(h, f)
            if res is None:
                fin_ventana = ini + dt.timedelta(days=1 if not f.get("hora_conocida", True) else 0)
                if ahora - fin_ventana > dt.timedelta(hours=cfg["horas_resultado_pendiente"]):
                    sin_resultado.append({"f": f, "estado": f"sin resultado más de {cfg['horas_resultado_pendiente']} h después "
                                                           "(aplazado, cancelado o fuente atrasada)"})
                continue
            y, marcador, id_p, cifras = res
            nuevos_res.append({"id": f["id"], "deporte": f["deporte"], "resultado": y, "gana_local": None if y is None else int(y == 0),
                               "marcador_visitante_local": marcador, "cifras": cifras, "id_partido": id_p,
                               "fuente": "base publicada data-latest", "base_sha256": sha_base, "anotado_utc": iso(ahora)})
    anexar_jsonl(p_res, nuevos_res)
    for r in nuevos_res:
        resultados[r["id"]] = r
    viejos = {}
    for s in sin_resultado:
        if s["estado"].startswith("sin resultado"):
            viejos[s["f"]["deporte"]] = viejos.get(s["f"]["deporte"], 0) + 1
    for d, k in viejos.items():
        problema(f"pendientes:{d}", f"{CORTO[d]}: {plural(k, 'evento', 'eventos')} sin resultado más de "
                 f"{cfg['horas_resultado_pendiente']} h después de su fecha. Se excluyen de la evaluación.")
    por_dep_sin = {}
    for s in sin_datos:
        por_dep_sin[s["deporte"]] = por_dep_sin.get(s["deporte"], 0) + 1
    for d, k in por_dep_sin.items():
        problema(f"sin_captura:{d}", f"{CORTO[d]}: {plural(k, 'evento', 'eventos')} del período sin predicción guardada.")

    # --- 5. Estado de los datos
    estado_datos, base_meta = [], {}
    if h is not None:
        base_meta = {r["key"]: r["value"] for r in h.execute("SELECT key, value FROM meta")}
        construida = parse_t(base_meta.get("updated_at"))
        edad = (ahora - construida).total_seconds() / 3600 if construida else None
        estado_datos.append(("Base publicada (data-latest)", iso(construida) or "DESCONOCIDO",
                             (f"hace {edad:.0f} h" if edad is not None else "") + (", SHA-256 verificado" if sha_base else "")))
        if edad is None or edad > cfg["horas_datos_viejos"]:
            problema("datos_viejos:base", f"La base publicada tiene {'?' if edad is None else f'{edad:.0f}'} h "
                     f"(límite {cfg['horas_datos_viejos']} h). Sus datos no se presentan como actuales.")
        q = lambda s, *p: h.execute(s, p).fetchone()
        estado_datos.append(("NHL: resultados y calendario", base_meta.get("nhl:updatedAt", "DESCONOCIDO"),
                             f"resultados hasta {q('SELECT MAX(game_date) FROM nhl_games WHERE home_goals IS NOT NULL')[0]}; "
                             f"{q('SELECT COUNT(*) FROM nhl_upcoming WHERE commence_time > ?', iso(ahora))[0]} partidos en calendario"))
        u = q("SELECT MAX(game_date) FROM naf_games WHERE home_points IS NOT NULL")[0] or ""
        estado_datos.append(("NFL: resultados y calendario", base_meta.get("naf:updatedAt", "DESCONOCIDO"),
                             f"resultados hasta {u[:4]}-{u[4:6]}-{u[6:]}; "
                             f"{q('SELECT COUNT(*) FROM naf_upcoming WHERE commence_time > ?', iso(ahora))[0]} partidos en calendario"))
        ligas_txt = ", ".join(f"{LIGAS.get(k[len('fb_history_through_'):], k)} {v[6:]}/{v[4:6]}" for k, v in sorted(base_meta.items())
                              if k.startswith("fb_history_through_") and v and v >= (ahora - dt.timedelta(days=60)).strftime("%Y%m%d"))
        estado_datos.append(("Fútbol: resultados", base_meta.get("fb_updated_at", "DESCONOCIDO"),
                             f"último resultado por liga: {ligas_txt}" if ligas_txt else "DESCONOCIDO"))
    else:
        if not fallo_paso:
            problema("datos:sin_base", "No se pudo abrir la base publicada.")
    cal_f = leer_json(os.path.join(raiz, "agente", "calendario_futbol.json"), None)
    cal_hasta = parse_t(cal_f.get("hasta")) if cal_f else None
    if cal_f:
        estado_datos.append(("Fútbol: calendario con hora (ESPN)", cal_f.get("consultado_utc", "DESCONOCIDO"),
                             f"{len(cal_f.get('partidos', []))} partidos hasta {iso(cal_hasta)}; se renueva desde el Mac de Victor"))
    if "football" in deportes and (not cal_hasta or cal_hasta < ahora + dt.timedelta(hours=cfg["ventana_captura_horas"])):
        problema("datos:calendario_futbol", "El calendario de fútbol con hora exacta está vencido o vence en menos de 36 h: "
                 "el fútbol sale con fecha aproximada y no se registra hasta que se renueve (necesita el Mac encendido).")
    estado_datos.append(("Cuotas (The Odds API)", "—", "no se consultan: 0 peticiones; no se muestran cuotas ni «valor»"))
    estado_datos.append(("Datos demo", "—", "desactivados (DEMO_FIXTURES=off)" + (f"; descartadas {descartes['demo']} filas" if descartes["demo"] else "")))

    # --- 6. Deportes sin cobertura (con su motivo, a partir de los datos)
    excluidos = []
    bm = base_meta
    n_api = lambda k: len(api.get(k) or [])
    excluidos.append(("Baloncesto universitario (NCAA) y WNBA",
                      "La NBA sí se cubre con el calendario de hoopR. La NCAA solo llega de ESPN en vivo, que este agente no consulta; "
                      f"la WNBA está en temporada baja (último partido en la base: {bm.get('bb_history_through_wnba', '?')}).",
                      "Calendario de ESPN accesible desde la corrida."))
    excluidos.append(("Béisbol (MLB)",
                      f"Temporada baja: no hay partidos hasta finales de marzo. Además, la base publicada solo llega al "
                      f"{bm.get('bsb_history_through_mlb', '?')} (le falta la temporada 2026).",
                      "Resultados de la MLB Stats API de 2026 en la base publicada."))
    excluidos.append(("Tenis (ATP, WTA)",
                      f"Los próximos partidos solo llegan con The Odds API. El histórico ATP está congelado desde "
                      f"{bm.get('history_through', '?')} porque su fuente dejó de actualizarse.",
                      "Cuotas (que este agente no usa) y una fuente de histórico viva."))
    excluidos.append(("MMA / UFC",
                      f"Las carteleras próximas solo llegan con The Odds API; último evento en la base: "
                      f"{(api.get('api_ufc_meta') or {}).get('historyThrough', '?')}. No hay un modelo validado de método ni de duración.",
                      "Cuotas (que este agente no usa)."))
    estado_datos.append(("NBA: resultados", base_meta.get("bb_updated_at", "DESCONOCIDO"), f"resultados hasta {base_meta.get('bb_history_through_nba', 'DESCONOCIDO')}; calendario de hoopR en GitHub"))
    estado_datos.append(("Béisbol / tenis / UFC / NCAA", "—", "sin eventos próximos accesibles: ver «Deportes sin cobertura»"))

    # --- 7. Evaluación (solo real: predicciones guardadas antes del evento y con resultado)
    ref = referencias(h, hoy) if h is not None else {}
    excluidos_eval = {s["f"]["id"] for s in sin_resultado}
    # Solo cuenta como pronóstico previo lo calculado Y guardado antes del inicio (hora exacta guardada o, en filas antiguas
    # sin hora, la del calendario investigado; si no hay ninguna, el inicio del día). La captura ya lo exige; esto lo
    # comprueba otra vez para que nada calculado después del inicio entre en la evaluación.
    def previa_al_inicio(f) -> bool:
        ini = parse_t(f.get("inicio_utc")) or parse_t(hora_calendario.get(f["id"])) or parse_t(f.get("fecha_local"))
        pred, guard = parse_t(f.get("predicha_utc")), parse_t(f.get("guardada_utc"))
        return bool(ini and pred and guard and pred < ini and guard < ini)
    descartes["evaluacion_posterior"] = sum(1 for f in predicciones if f["id"] in resultados and not previa_al_inicio(f))
    evaluacion, numericas, cambios = {}, {}, []
    corte = ahora - dt.timedelta(days=cfg["ventana_reciente_dias"])
    for d in deportes:
        casos, nums = [], {}
        for f in predicciones:
            r = resultados.get(f["id"])
            if f["deporte"] != d or not r or f["id"] in excluidos_eval or not previa_al_inicio(f):
                continue
            y = r.get("resultado")
            if y is None and "resultado" not in r and r.get("gana_local") is not None:  # filas del formato anterior
                y = 0 if r["gana_local"] == 1 else 1
            if y is None:  # empate en la NFL: no se puntúa
                continue
            if d == "football":
                rf = (ref.get("football") or {}).get(f["competicion_id"])
                if not rf:
                    continue
                p = [f["p_local"], f["p_empate"], f["p_visitante"]]
                casos.append({"p": p, "ref": rf["hda"], "y": y, "inicio": inicio_de(f), "version": f.get("version_modelo")})
            else:
                base = (ref.get(d) or {}).get("local", 0.5)
                pm = f.get("p_mercado_local")
                casos.append({"p": [f["p_local"], 1 - f["p_local"]], "ref": [base, 1 - base], "y": y,
                              "pm": [pm, 1 - pm] if pm is not None else None, "inicio": inicio_de(f), "version": f.get("version_modelo")})
            ex, ci = f.get("extras") or {}, r.get("cifras")
            if ci:
                tot = ci["local"] + ci["visitante"]
                if d == "nhl" and ex.get("goles_total") is not None and (ref.get("nhl") or {}).get("total"):
                    nums.setdefault("Goles totales", []).append((ex["goles_total"], tot, ref["nhl"]["total"]))
                if d == "nfl" and ex.get("total") is not None and (ref.get("nfl") or {}).get("total"):
                    nums.setdefault("Puntos totales", []).append((ex["total"], tot, ref["nfl"]["total"]))
                    nums.setdefault("Diferencia de puntos (local)", []).append(
                        (ex["margen_local"], ci["local"] - ci["visitante"], ref["nfl"]["margen"]))
                if d == "basketball" and ex.get("total") is not None and (ref.get("basketball") or {}).get("total"):
                    nums.setdefault("Puntos totales", []).append((ex["total"], tot, ref["basketball"]["total"]))
                    nums.setdefault("Diferencia de puntos (local)", []).append(
                        (ex["margen_local"], ci["local"] - ci["visitante"], ref["basketball"]["margen"]))
                if d == "football" and ex.get("goles_total") is not None:
                    rf = (ref.get("football") or {}).get(f["competicion_id"])
                    if rf and rf.get("total"):
                        nums.setdefault("Goles totales", []).append((ex["goles_total"], tot, rf["total"]))
        evaluacion[d] = evaluar_prob(casos, veces, rng)
        evaluacion[d]["periodo"] = (min(c["inicio"] for c in casos).date().isoformat() + " a " +
                                    max(c["inicio"] for c in casos).date().isoformat()) if casos else None
        numericas[d] = {k: evaluar_num(v, veces, rng) for k, v in nums.items()}
        b = lambda c: sum((pk - (1 if k == c["y"] else 0)) ** 2 for k, pk in enumerate(c["p"])) / 2
        rec = [b(c) for c in casos if c["inicio"] >= corte]
        ant = [b(c) for c in casos if c["inicio"] < corte]
        if len(rec) >= cfg["cambio_n_min_reciente"] and len(ant) >= cfg["cambio_n_min_previo"]:
            ic = bootstrap_dif_grupos(rec, ant, veces, rng)
            if ic and (ic[0] > 0 or ic[1] < 0):
                sentido = "peor" if ic[0] > 0 else "mejor"
                texto = (f"{CORTO[d]}: en los últimos {cfg['ventana_reciente_dias']} días el Brier es {sentido} que antes "
                         f"({num(sum(rec) / len(rec))} contra {num(sum(ant) / len(ant))}; IC 95 % de la diferencia "
                         f"{num(ic[0])} a {num(ic[1])}; {len(rec)} y {len(ant)} casos).")
                cambios.append(texto)
                problema(f"rendimiento:{d}:{sentido}", texto, aviso=(sentido == "peor"))
            else:
                cambios.append(f"{CORTO[d]}: sin cambio distinguible del azar entre los últimos {cfg['ventana_reciente_dias']} días y lo anterior.")
        else:
            cambios.append(f"{CORTO[d]}: aún no hay casos para comparar periodos ({len(rec)} recientes y {len(ant)} anteriores; "
                           f"hacen falta {cfg['cambio_n_min_reciente']} y {cfg['cambio_n_min_previo']}).")
        vistas = estado.get("versiones_vistas", {}).get(d, [])
        actuales = sorted({f["version_modelo"] for f in predicciones if f["deporte"] == d and f.get("version_modelo")})
        for v in actuales:
            if vistas and v not in vistas:
                cambios.append(f"{CORTO[d]}: nueva versión del modelo «{v}». Sus predicciones se evalúan junto a las anteriores; "
                               "si cambia el rendimiento, conviene separarlas.")
        estado.setdefault("versiones_vistas", {})[d] = actuales

    # Backtest de la app (SIMULADO): todos los deportes que lo tengan, nunca mezclado con lo real.
    simulado = []
    nombres_bt = {"nhl": "Hockey (NHL)", "nfl": "Fútbol americano (NFL)", "football": "Fútbol", "basketball": "Baloncesto",
                  "baseball": "Béisbol", "tennis": "Tenis", "ufc": "MMA / UFC"}
    for clave_bt, nombre_bt in nombres_bt.items():
        wf = leer_json(os.path.join(trab, "app", "experiments", "walkforward", f"{clave_bt}.json"), None)
        if not wf or "global" not in wf:
            continue
        g = wf["global"]
        base = (g.get("baselines") or {}).get("Gana el local") or {}
        per = wf.get("periodos") or []
        desde = min((p.get("desde") for p in per if p.get("desde")), default=None)
        hasta = max((p.get("hasta") for p in per if p.get("hasta")), default=None)
        fmt = lambda s: None if not s else (s if "-" in s else f"{s[:4]}-{s[4:6]}-{s[6:]}")
        simulado.append({"deporte": nombre_bt, "generado": (wf.get("generado") or "")[:10], "version": wf.get("model_version"),
                         "periodo": f"{fmt(desde)} a {fmt(hasta)}" if desde else "DESCONOCIDO", "n": g["modelo"]["n"],
                         "acierto": g["modelo"]["accuracy"], "brier": g["modelo"]["brier"], "brier_local": base.get("brier"),
                         "brier_uniforme": g["modelo"].get("brierUniforme"), "ece": g["modelo"]["ece"]})

    # --- 8. Avisos: solo los NUEVOS se notifican
    activos_antes = estado.get("alertas_activas", {})
    activos, alertas_nuevas = {}, []
    for p in problemas:
        activos[p["clave"]] = activos_antes.get(p["clave"], {"desde": iso(ahora)}) | {"texto": p["texto"]}
        if p["aviso"] and p["clave"] not in activos_antes:
            alertas_nuevas.append(p["texto"])
    resueltos = [v["texto"] for k, v in activos_antes.items() if k not in activos]
    estado["alertas_activas"] = activos

    # --- 9. Reporte
    hace24 = ahora - dt.timedelta(hours=24)
    ultimas24 = [f for f in predicciones if parse_t(f["guardada_utc"]) > hace24]
    en_periodo = []
    for f in predicciones:
        ini = inicio_de(f)
        if f.get("hora_conocida", True):
            if ini and ahora < ini <= limite:
                en_periodo.append(f)
        elif ini and ahora.date() < ini.date() <= limite.date():
            en_periodo.append(f)
    L = []
    w = L.append
    w(f"# Sports Predictor — reporte del {fecha_larga(hoy)}")
    w("")
    w("Informe de análisis deportivo generado por el agente de calidad. Las probabilidades son estimaciones del modelo de la app, "
      "no hechos ni garantías; este informe no recomienda apuestas, mercados ni importes.")
    w("")
    w("## 1. Resumen general")
    w("")
    cuenta = {d: sum(1 for f in en_periodo if f["deporte"] == d) for d in deportes}
    w("| Dato | Valor |")
    w("| --- | --- |")
    w(f"| Generado | {ahora.astimezone(zona).strftime('%Y-%m-%d %H:%M')} |")
    w(f"| Zona horaria | {cfg.get('zona_horaria')} (todas las horas del informe) |")
    w(f"| Período cubierto | {hora_local(ahora, zona)} a {hora_local(limite, zona)} ({cfg['ventana_captura_horas']} h) |")
    w(f"| Deportes con eventos y modelo | " + ", ".join(f"{NOMBRE[d]}: {plural(cuenta[d], 'evento', 'eventos')}" for d in deportes) + " |")
    w("| Deportes sin cobertura | Béisbol, tenis, MMA/UFC, baloncesto NCAA y WNBA (motivos en la sección 2) |")
    w(f"| Eventos sin datos suficientes | {len(sin_datos)} |")
    w(f"| Datos | base publicada {iso(parse_t(base_meta.get('updated_at'))) or 'DESCONOCIDO'}; detalle en la sección 4 |")
    w(f"| Registro | {len(predicciones)} predicciones guardadas antes del evento; {plural(len(ultimas24), 'nueva', 'nuevas')} en 24 h |")
    w("")
    if alertas_nuevas or resueltos:
        w("**Avisos**")
        w("")
        for t in alertas_nuevas:
            w(f"- Nuevo: {t}")
        for t in resueltos:
            w(f"- Resuelto: {t}")
        w("")

    w("## 2. Eventos por deporte")
    w("")
    w("En cada tabla, los datos recientes son hechos de la base publicada; las columnas «Modelo» son estimaciones guardadas antes "
      "del evento. «Falta» lista lo que la app marca como DESCONOCIDO. «Reg.» es la línea del registro y su hora de guardado.")
    w("")

    def reg_txt(f):
        return f"n.º {f['n']} · {hora_local(parse_t(f['guardada_utc']), zona)}"

    def ctx_actual(f):
        it = (proximos.get(f["deporte"]) or {}).get(f["id"]) if f["deporte"] in ("nhl", "nfl") else None
        if not it:
            return None
        tm = it.get("teams") or (it.get("prediction") or {}).get("teams") or {}
        return {lado: {k: (tm.get(lado) or {}).get(k) for k in ("eloRank", "goalsFor", "goalsAgainst", "pf", "pa", "lastDate")
                       if (tm.get(lado) or {}).get(k) is not None} for lado in ("home", "away")}

    def ctx_txt(f, claves):
        c = f.get("contexto")
        nota = ""
        if not c:
            c, nota = ctx_actual(f) or {}, " (hechos de esta corrida)"
        partes = []
        for lado in ("away", "home"):
            t = c.get(lado) or {}
            trozos = []
            if t.get("eloRank"):
                trozos.append(f"puesto Elo {t['eloRank']}")
            for k, etq in claves:
                if t.get(k) is not None:
                    v = t[k]
                    if isinstance(v, dict):
                        v = "-".join(str(v.get(x, "?")) for x in ("wins", "draws", "losses") if x in v)
                    elif isinstance(v, list):
                        v = "".join(v[:5])
                    elif isinstance(v, float):
                        v = num(v, 1)
                    trozos.append(f"{etq} {v}")
            partes.append(" ".join(trozos) if trozos else "—")
        return (" / ".join(partes) + nota) if any(p != "—" for p in partes) else "DESCONOCIDO"

    def falta_txt(f):
        fl = f.get("faltantes")
        if fl is None:
            it = (proximos.get(f["deporte"]) or {}).get(f["id"]) if f["deporte"] in ("nhl", "nfl") else None
            return ("; ".join(dict.fromkeys(faltantes_de(it))) + " (según esta corrida)") if it else "DESCONOCIDO"
        return "; ".join(dict.fromkeys(fl)) or "nada marcado"

    def prob_txt(f, etiquetas):
        pv = f.get("p_visitante")
        if pv is None and f.get("p_local") is not None and f["deporte"] in ("nhl", "nfl"):
            pv = 1 - f["p_local"]
        ps = [f.get("p_local"), f.get("p_empate"), pv]
        out = " · ".join(f"{e} {pct(p)}" for e, p in zip(etiquetas, ps) if p is not None)
        iv = f.get("intervalo")
        if iv:
            out += f" (favorito {pct(iv['bajo'])}–{pct(iv['alto'])}, ±1σ)"
        return out

    for d in deportes:
        w(f"### {NOMBRE[d]}")
        w("")
        evs = sorted([f for f in en_periodo if f["deporte"] == d],
                     key=lambda f: (f.get("competicion", ""), inicio_de(f) or ahora, f["evento"]))
        act = sorted({f.get("calendario_actualizado") for f in evs if f.get("calendario_actualizado")})
        w(f"Calendario: {CALENDARIO[d]}" + (f", actualizado {act[-1]}" if act else "") +
          ". Predicción: " + ({"football": "cálculo de la app (POST /api/football/predict)",
                                  "basketball": "cálculo de la app (POST /api/basketball/predict)"}.get(d, "registro de la app")) +
          f", versión {(evs[0].get('version_modelo') if evs else None) or (versiones.get({'nhl': 'nhl', 'nfl': 'nfl', 'football': 'futbol', 'basketball': 'baloncesto'}[d]) or {}).get('model_version', 'DESCONOCIDO')}.")
        w("")
        if not evs:
            w("Sin eventos con predicción en el período.")
            w("")
            continue
        NG = "no guardada con esta predicción"
        if d == "nhl":
            w("| Hora | Partido | Modelo: gana (con prórroga y tanda) | Modelo: 60 min (L · E · V) | Modelo: goles esperados (V–L, total) | Datos recientes (V / L) | Falta | Reg. |")
            w("| --- | --- | --- | --- | --- | --- | --- | --- |")
            for f in evs:
                ex = f.get("extras") or {}
                p60 = (" · ".join(pct(ex.get(k)) for k in ("p60_local", "p60_empate", "p60_visitante"))
                       if ex.get("p60_local") is not None else (f"empate {pct(ex.get('p60_empate'))}" if ex.get("p60_empate") is not None else NG))
                gol = (f"{num(ex.get('goles_visitante'), 1)}–{num(ex.get('goles_local'), 1)} ({num(ex.get('goles_total'), 1)})"
                       if ex.get("goles_local") is not None else (NG if not ex else "estimación no disponible"))
                w(f"| {hora_local(inicio_de(f), zona)} | {f['evento']} | {prob_txt(f, ['L', 'E', 'V'])} | {p60} | {gol} | "
                  f"{ctx_txt(f, [('goalsFor', 'GF'), ('goalsAgainst', 'GC'), ('lastDate', 'últ.')])} | {falta_txt(f)} | {reg_txt(f)} |")
        elif d == "nfl":
            w("| Hora | Partido | Modelo: gana | Modelo: puntos esperados (V–L) | Modelo: diferencia y total | QB (V / L) | Datos recientes (V / L) | Falta | Reg. |")
            w("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
            for f in evs:
                ex = f.get("extras") or {}
                pts = (f"{num(ex.get('puntos_visitante'), 1)}–{num(ex.get('puntos_local'), 1)}"
                       if ex.get("puntos_local") is not None else (NG if not ex else "estimación no disponible"))
                dif = (f"local {'+' if (ex.get('margen_local') or 0) >= 0 else ''}{num(ex.get('margen_local'), 1)}; total {num(ex.get('total'), 1)}"
                       if ex.get("margen_local") is not None else (NG if not ex else "estimación no disponible"))
                qb = (f"{ex.get('qb_visitante') or 'DESCONOCIDO'} / {ex.get('qb_local') or 'DESCONOCIDO'}"
                      + (" (supuestos)" if ex.get("qb_supuestos") else "")) if ex else "no guardado con esta predicción"
                w(f"| {hora_local(inicio_de(f), zona)} | {f['evento']} | {prob_txt(f, ['L', 'E', 'V'])} | {pts} | {dif} | {qb} | "
                  f"{ctx_txt(f, [('pf', 'PF'), ('pa', 'PC')])} | {falta_txt(f)} | {reg_txt(f)} |")
        elif d == "basketball":
            w("| Hora | Partido | Modelo: probabilidad de ganar | Modelo: puntos esperados (V–L, medias) | Modelo: diferencia y total esperados | Datos recientes (V / L) | Falta | Reg. |")
            w("| --- | --- | --- | --- | --- | --- | --- | --- |")
            for f in evs:
                ex = f.get("extras") or {}
                pts = (f"{num(ex.get('puntos_visitante'), 1)}–{num(ex.get('puntos_local'), 1)}"
                       if ex.get("puntos_local") is not None else "estimación no disponible")
                dif = (f"local {'+' if (ex.get('margen_local') or 0) >= 0 else ''}{num(ex.get('margen_local'), 1)}; total {num(ex.get('total'), 1)}"
                       if ex.get("margen_local") is not None else "estimación no disponible")
                w(f"| {hora_local(inicio_de(f), zona)} | {f['evento']} | {prob_txt(f, ['L', 'E', 'V'])} | {pts} | {dif} | "
                  f"{ctx_txt(f, [('last5', 'últ. 5')])} | {falta_txt(f)} | {reg_txt(f)} |")
        else:
            w("| Fecha y hora | Competición | Partido | Modelo: 1 · X · 2 | Modelo: goles esperados (V–L, total) | Datos recientes (V / L) | Cara a cara (L · E · V) | Falta | Reg. |")
            w("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
            for f in evs:
                ex = f.get("extras") or {}
                gol = (f"{num(ex.get('goles_visitante'), 2)}–{num(ex.get('goles_local'), 2)} ({num(ex.get('goles_total'), 2)})"
                       if ex.get("goles_local") is not None else "estimación no disponible")
                hh = (f.get("contexto") or {}).get("h2h")
                h2h_txt = (f"{hh['homeWins']} · {hh['draws']} · {hh['awayWins']} en {hh['total']}" if hh and hh.get("total") else "sin datos")
                cuando = hora_local(parse_t(f["inicio_utc"]), zona) if f.get("inicio_utc") else f"{f.get('fecha_local')} (hora DESCONOCIDA)"
                w(f"| {cuando} | {f['competicion']} | {f['evento']} | {prob_txt(f, ['1', 'X', '2'])} | {gol} | "
                  f"{ctx_txt(f, [('last5', 'últ. 5')])} | {h2h_txt} | {falta_txt(f)} | {reg_txt(f)} |")
        w("")
        if d == "nhl":
            w("«Gana» incluye prórroga y tanda; «60 min» es el tiempo reglamentario, donde el empate es posible. "
              "El rango ±1σ es el que calcula la app para el favorito (ruido de los ratings y error histórico de calibración).")
        elif d == "nfl":
            w("Diferencia: puntos de ventaja esperados del local (negativo = gana el visitante). Los QB marcados «supuestos» "
              "no están confirmados; un cambio de QB puede mover mucho la estimación.")
        elif d == "basketball":
            w("Diferencia: puntos de ventaja esperados del local. La línea de puntos totales es la del propio modelo (su proyección "
              "redondeada), no la de una casa de apuestas. La app no conoce lesiones ni descansos.")
        else:
            w("1 = local, X = empate, 2 = visitante. «Últ. 5»: los cinco últimos resultados en la base (W victoria, D empate, L derrota). "
              "«Cara a cara»: partidos entre ambos en la base. Fuera de la Premier League la app no conoce bajas ni alineaciones. "
              "No hay intervalo calculado para fútbol: «estimación no disponible».")
        w("")

    w("### Eventos sin datos suficientes")
    w("")
    if sin_datos:
        w("| Deporte | Evento | Fecha | Motivo |")
        w("| --- | --- | --- | --- |")
        for s in sorted(sin_datos, key=lambda s: (s["deporte"], s["inicio"] or ahora)):
            fch = hora_local(s["inicio"], zona) if s["inicio"] and s["deporte"] != "football" else (s["inicio"].date().isoformat() if s["inicio"] else "DESCONOCIDO")
            w(f"| {CORTO[s['deporte']]} | {s['evento']} | {fch} | {s['motivo']} |")
    else:
        w("Ninguno en el período: todos los eventos del calendario tienen predicción guardada.")
    w("")
    if sin_resultado:
        w("Eventos registrados sin resultado (no se evalúan hasta que lo tengan):")
        w("")
        for s in sin_resultado:
            w(f"- {CORTO[s['f']['deporte']]} · {s['f']['evento']} ({s['f'].get('inicio_utc') or s['f'].get('fecha_local')}): {s['estado']}.")
        w("")
    w("### Deportes sin cobertura")
    w("")
    w("| Deporte | Por qué no hay eventos | Qué haría falta |")
    w("| --- | --- | --- |")
    for nombre_d, motivo, falta in excluidos:
        w(f"| {nombre_d} | {motivo} | {falta} |")
    w("")

    w("## 3. Evaluación histórica")
    w("")
    w("### Predicciones reales (guardadas antes del evento)")
    w("")
    w("Brier: error cuadrático de las probabilidades, en la misma escala que el backtest de la app (0 es perfecto; dar a todos "
      "los resultados la misma probabilidad da 0,250 con dos resultados y 0,333 con tres). Fútbol tiene tres resultados y los "
      "demás dos: sus cifras no se comparan entre sí. Diferencia negativa = el modelo mejora la referencia sencilla.")
    w("")
    w("| Deporte | Tipo de predicción | Casos | Período | Acierto (IC 95 %) | Acierto esperado | Brier modelo / referencia | Diferencia (IC 95 %) | Log loss modelo / ref. | ECE |")
    w("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    tipos = {"nhl": "ganador (con prórroga)", "nfl": "ganador", "football": "1X2", "basketball": "ganador"}
    for d in deportes:
        ev = evaluacion[d]
        if not ev["n"]:
            w(f"| {CORTO[d]} | {tipos[d]} | 0 | — | — | — | — | — | — | — |")
            continue
        ic, icd = ev["acierto_ic95"], ev["dif_brier_ic95"]
        w(f"| {CORTO[d]} | {tipos[d]} | {ev['n']} | {ev['periodo']} | {pct(ev['acierto'], 1)} ({pct(ic[0])}–{pct(ic[1])}) | "
          f"{pct(ev['acierto_esperado'], 1)} | {num(ev['brier'])} / {num(ev['brier_referencia'])} | {num(ev['dif_brier'])} "
          f"({num(icd[0]) if icd else '—'} a {num(icd[1]) if icd else '—'}) | {num(ev['logloss'])} / {num(ev['logloss_referencia'])} | {num(ev['ece'])} |")
    w("")
    filas_num = [(d, k, v) for d in deportes for k, v in numericas[d].items() if v["n"]]
    if filas_num:
        w("| Deporte | Estimación numérica | Casos | Error medio (MAE) modelo / referencia | Diferencia (IC 95 %) | Sesgo medio |")
        w("| --- | --- | --- | --- | --- | --- |")
        for d, k, v in filas_num:
            ic = v["dif_mae_ic95"]
            w(f"| {CORTO[d]} | {k} | {v['n']} | {num(v['mae'], 2)} / {num(v['mae_referencia'], 2)} | "
              f"{num(v['mae'] - v['mae_referencia'], 2)} ({num(ic[0], 2) if ic else '—'} a {num(ic[1], 2) if ic else '—'}) | {num(v['sesgo'], 2)} |")
        w("")
    else:
        w("Estimaciones numéricas (goles, puntos, diferencia): aún sin casos con resultado.")
        w("")
    for d in deportes:
        ev = evaluacion[d]
        if d == "football":
            w("- Fútbol, referencia: frecuencia de local, empate y visitante de cada liga en sus tres temporadas anteriores.")
        elif ref.get(d):
            extra = f"; total medio {num(ref[d].get('total'), 2)}" if ref[d].get("total") else ""
            extra += f"; diferencia media del local {num(ref[d].get('margen'), 2)}" if ref[d].get("margen") is not None else ""
            w(f"- {CORTO[d]}, referencia: el local gana el {pct(ref[d]['local'], 1)} ({ref[d]['n']} partidos, {ref[d]['periodo']}{extra}).")
        if ev["n"]:
            w(f"- {CORTO[d]}: {etiqueta_n(ev['n'], cfg)}.")
            if ev.get("calibracion"):
                w(f"- {CORTO[d]}, calibración (prob. del favorito → cuántas veces acertó): "
                  + "; ".join(f"{c['tramo']}: {pct(c['prob_media'])} → {pct(c['acierto'])} (n={c['n']})" for c in ev["calibracion"]) + ".")
            if ev.get("mercado"):
                mk = ev["mercado"]
                w(f"- {CORTO[d]}, frente a la línea publicada de nflverse ({plural(mk['n'], 'caso', 'casos')}): Brier modelo "
                  f"{num(mk['brier_modelo'])}, línea {num(mk['brier_mercado'])}.")
    if "nhl" in deportes:
        w("- NHL, tiempo reglamentario (60 min): estimación guardada pero no evaluable, porque la fuente de resultados no indica si el partido se decidió en prórroga.")
    if all(evaluacion[d]["n"] == 0 for d in deportes):
        w("")
        w("Todavía no hay predicciones guardadas antes del evento que ya tengan resultado. La evaluación real empieza cuando se "
          "jueguen los eventos registrados; no se usan predicciones reconstruidas después.")
    w("")
    w("### Referencia simulada (backtest de la app; no es rendimiento real)")
    w("")
    if simulado:
        w("| Deporte | Período del backtest | Calculado | Versión | Casos | Acierto | Brier modelo | Brier «gana el local» | Brier «al azar» | ECE |")
        w("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
        for s in simulado:
            w(f"| {s['deporte']} | {s['periodo']} | {s['generado']} | {s['version']} | {s['n']} | {pct(s['acierto'], 1)} | {num(s['brier'])} | "
              f"{num(s['brier_local']) if s['brier_local'] is not None else 'no aplica'} | {num(s['brier_uniforme'])} | {num(s['ece'])} |")
        w("")
        w("El backtest reconstruye predicciones fuera de muestra con datos pasados: dice qué esperar, no lo que el modelo dijo antes de "
          "cada partido. Cada deporte tiene su propia escala: no se comparan entre sí.")
    else:
        w("No disponible en esta corrida.")
    w("")

    w("## 4. Estado de los datos y faltantes")
    w("")
    w("| Fuente | Actualizada (UTC) | Estado |")
    w("| --- | --- | --- |")
    for k, t, v in estado_datos:
        w(f"| {k} | {t} | {v} |")
    w("")
    errores = [p["texto"] for p in problemas]
    w("Errores y cobertura parcial: " + ("; ".join(errores) if errores else "ninguno en esta corrida") + ".")
    w(f"Descartadas por la regla «antes del inicio»: {descartes['despues_del_inicio']}. Ya registradas antes (no se duplican): {descartes['ya_registradas']}.")
    w("")

    w("## 5. Incertidumbre y limitaciones")
    w("")
    w(f"- Con menos de {cfg['n_minimo']} casos por deporte los números son ruido; hasta {cfg['n_orientativo']} el intervalo sigue siendo amplio. IC del 95 %: Wilson para el acierto, bootstrap para Brier y MAE.")
    w("- Acertar al favorito no es rentabilidad, y una probabilidad alta no es certeza: un 70 % falla 3 de cada 10 veces si está bien calibrado.")
    w("- Las rachas no se usan: un cambio solo se señala si la diferencia entre periodos queda fuera del azar con muestra suficiente.")
    w("- Sin cuotas no hay comparación con el mercado salvo la línea publicada de nflverse en la NFL.")
    w("- Cobertura: NHL, NFL y las ligas de fútbol con calendario publicado (sin hora). Un evento fuera de la ventana de una corrida queda sin predicción; no se rellena después.")
    w("")
    w("## 6. Cambios y posibles problemas")
    w("")
    for t in cambios:
        w(f"- {t}")
    w("")
    w("## Fuentes y cálculos")
    w("")
    w("| Cifra | De dónde sale |")
    w("| --- | --- |")
    w(f"| Probabilidades, goles, puntos, QB y rango ±1σ de NHL y NFL | Registro de predicciones de la app y su API en la misma corrida; rama {cfg['rama_app']}, commit {(versiones.get('nhl') or {}).get('git_commit', 'DESCONOCIDO')} |")
    w(f"| Probabilidades y goles esperados de fútbol | POST /api/football/predict de la app, versión {v_fut.get('model_version', 'DESCONOCIDO')} |")
    w(f"| Datos recientes, resultados y calendarios | Base publicada data-latest (SHA-256 {sha_base[:12] if sha_base else 'DESCONOCIDO'}), fuentes por deporte en la sección 4 |")
    w("| Acierto, Brier, log loss, ECE, MAE, IC | agente/informe.py sobre registro/predicciones.jsonl y registro/resultados.jsonl |")
    w("| Referencias sencillas | Frecuencias y medias de las tres temporadas anteriores, de la base publicada |")
    w("| Backtest | experiments/walkforward/<deporte>.json de la app (simulado) |")
    w("")
    w(f"Registro verificable: rama `agente-calidad`, carpeta `registro/` (cadena SHA-256 {'íntegra' if not rotas else 'ROTA'}, última huella {ultimo_hash[:12] or '—'}). "
      "Cada fila de las tablas de eventos lleva su número de línea («Reg.»).")
    md = "\n".join(L) + "\n"

    # --- 9b. Página «Panorama deportivo»: próximos, en curso y finalizados (salida/partidos.html).
    # Hasta 36 h: lo guardado en el registro antes del evento, con sus resultados reales. De 36 h a 7 días:
    # previas (cálculo de esta corrida, marcadas como tales). Más los partidos de competiciones sin modelo.
    desde_pag = ahora - dt.timedelta(hours=36)
    DURACION = {"nhl": 3, "nfl": 3.5, "basketball": 3, "football": 2}
    datos_hasta = {"basketball": base_meta.get("bb_history_through_nba")}
    if h is not None:
        try:
            datos_hasta["nhl"] = (h.execute("SELECT MAX(game_date) FROM nhl_games WHERE home_goals IS NOT NULL").fetchone() or [None])[0]
            datos_hasta["nfl"] = (h.execute("SELECT MAX(game_date) FROM naf_games WHERE home_points IS NOT NULL").fetchone() or [None])[0]
        except sqlite3.Error:
            pass  # sin esas tablas: la fecha queda DESCONOCIDA y la página lo dice
    estado_fuente = {}  # clave → estado según el calendario investigado (aplazado, cancelado…), si lo trae
    for it in api.get("futbol_predicciones") or []:
        if it.get("estado_espn") and it.get("liga"):
            ini_c = parse_t(it.get("inicio")) if it.get("inicio") else None
            fecha_c = ini_c.date().isoformat() if ini_c else it.get("fecha")
            estado_fuente[f"football|{it['liga']}|{fecha_c}|{it.get('visitante')}|{it.get('local')}"] = it["estado_espn"]
    # Historial: se confirma que está incompleto solo si hay partidos de la temporada en curso que, según el
    # calendario de la app, ya debían jugarse después del último resultado y no tienen resultado (se descartan
    # los que el calendario de ESPN todavía da como futuros). Sin calendario de la temporada, no se confirma.
    hoy_loc = ahora.astimezone(ZoneInfo(cfg.get("zona_horaria", "America/Vancouver"))).date()
    futuros_cal = {(it.get("liga"), it.get("local"), it.get("visitante")) for it in api.get("futbol_predicciones") or []
                   if it.get("inicio") and it.get("liga")}
    # Tampoco cuentan como «ya jugados» los que, según la hora guardada, aún no pueden haber terminado.
    for f_ in predicciones + nuevas + previas:
        t_ = parse_t(f_.get("inicio_utc")) if f_.get("deporte") == "football" and f_.get("hora_conocida", True) else None
        if t_ and t_ + dt.timedelta(hours=DURACION["football"]) > ahora:
            futuros_cal.add((f_.get("competicion_id"), f_.get("id_local"), f_.get("id_visitante")))
    faltan_liga: dict = {}
    if h is not None:
        try:
            for liga, temp in h.execute("SELECT league, MAX(season) FROM fb_matches GROUP BY league").fetchall():
                ht = base_meta.get(f"fb_history_through_{liga}")
                # Con calendario de ESPN para la liga, la jornada nominal de hoy también cuenta: lo que aún no se jugó
                # figura ahí como futuro y se descarta. Sin él, solo cuentan fechas anteriores a hoy.
                op = "<=" if any(x[0] == liga for x in futuros_cal) else "<"
                filas_rf = h.execute("SELECT league, home_id, away_id, fixture_date FROM remaining_fixtures WHERE sport = 'football' AND league = ? "
                                     f"AND season = ? AND fixture_date > ? AND fixture_date {op} ?",
                                     (liga, temp, ht or "0", hoy_loc.strftime("%Y%m%d"))).fetchall()
                hay_cal = h.execute("SELECT 1 FROM remaining_fixtures WHERE sport = 'football' AND league = ? AND season = ? LIMIT 1",
                                    (liga, temp)).fetchone()
                faltan_liga[liga] = ([r[3] for r in filas_rf if (r[0], r[1], r[2]) not in futuros_cal] if hay_cal else None)
        except sqlite3.Error:
            pass

    # NHL, NFL y NBA: el calendario de la app (tablas *_upcoming) conserva los partidos hasta que entra su resultado.
    # Los que ya terminaron (inicio + duración) después del último resultado siguen sin resultado.
    act_dep = {"nhl": base_meta.get("nhl:updatedAt"), "nfl": base_meta.get("naf:updatedAt"),
               "basketball": base_meta.get("bb_updated_at"), "football": base_meta.get("fb_updated_at")}
    jugados_sin: dict = {}
    if h is not None:
        for d_, sql in (("nhl", "SELECT commence_time FROM nhl_upcoming"),
                        ("nfl", "SELECT commence_time FROM naf_upcoming WHERE league = 'nfl'"),
                        ("basketball", "SELECT commence_time FROM bb_upcoming WHERE league = 'nba'")):
            try:
                tt = [parse_t(r[0]) for r in h.execute(sql).fetchall()]
            except sqlite3.Error:
                continue
            dh_d = parse_t(datos_hasta.get(d_)) if datos_hasta.get(d_) else None
            jugados_sin[d_] = [t for t in tt if t and t + dt.timedelta(hours=DURACION[d_]) <= ahora
                               and (dh_d is None or t.date() > dh_d.date())]

    def historial(dep: str, liga: str | None, dh_t):
        """incompleto: faltan resultados de partidos jugados ANTES de la última actualización de datos de la app
        (la actualización no los trajo). pendiente: solo faltan partidos jugados DESPUÉS (aún no podían estar).
        sin_confirmar: no hay calendario con el que comprobarlo; la antigüedad del último resultado no basta."""
        if not dh_t:
            return {"hasta": None, "faltan": None, "estado": "desconocido", "actualizado": None}
        act = act_dep.get(dep)
        act_t = parse_t(act) if act else None
        # La app actualiza sus datos una vez al día; más de `horas_datos_viejos` sin actualizar ya no es lo esperado.
        atrasada = bool(act_t and ahora - act_t > dt.timedelta(hours=cfg["horas_datos_viejos"]))
        base = {"hasta": dh_t.date().isoformat(), "actualizado": act, "atrasada": atrasada}
        if dep == "football":
            fechas = faltan_liga.get(liga)
            if fechas is None:
                return {**base, "faltan": None, "estado": "sin_confirmar", "motivo": "sin_calendario"}
            if not fechas:
                return {**base, "faltan": 0, "estado": "al_dia"}
            antes = [f_ for f_ in fechas if act_t and f_ < act_t.strftime("%Y%m%d")]
            return {**base, "faltan": len(fechas), "fechas": sorted({f"{f_[:4]}-{f_[4:6]}-{f_[6:]}" for f_ in fechas}),
                    "estado": "incompleto" if antes or not act_t else "pendiente"}
        jug = jugados_sin.get(dep)
        if not jug:
            return {**base, "faltan": None, "estado": "sin_confirmar",
                    "motivo": "calendario_parcial" if dep in jugados_sin else "sin_calendario"}
        antes = [t for t in jug if act_t and t + dt.timedelta(hours=DURACION[dep]) <= act_t]
        return {**base, "faltan": len(jug), "fechas": sorted({iso(t) for t in jug}),
                "estado": "incompleto" if antes or not act_t else "pendiente"}

    ESTADO_FUENTE = {"STATUS_POSTPONED": "aplazado", "STATUS_CANCELED": "cancelado", "STATUS_SUSPENDED": "suspendido",
                     "STATUS_ABANDONED": "suspendido", "STATUS_DELAYED": "retrasado"}
    partidos = []
    for f in predicciones + previas:
        ini = inicio_de(f)
        hora_externa = None
        if not f.get("hora_conocida", True) and hora_calendario.get(f["id"]):
            hora_externa = hora_calendario[f["id"]]  # fila antigua sin hora: se muestra la del calendario investigado
            ini = parse_t(hora_externa)
        if ini is None:
            continue
        con_hora = f.get("hora_conocida", True) or bool(hora_externa)
        if con_hora and not (desde_pag <= ini <= limite_pag):
            continue
        if not con_hora and not ((desde_pag.date() <= ini.date() <= limite_pag.date())):
            continue
        ex = f.get("extras") or {}
        dep = f["deporte"]
        pv = f.get("p_visitante")
        if pv is None and f.get("p_local") is not None and dep in ("nhl", "nfl", "basketball"):
            pv = r6(1 - f["p_local"])
        res = resultados.get(f["id"])
        real = None
        if res:
            ci = res.get("cifras")
            if ci:
                real = {"local": ci["local"], "visitante": ci["visitante"], "anotado": res.get("anotado_utc")}
                if res.get("tipo") == "correccion":
                    real["corregido"] = {"antes": res.get("cifras_anteriores"), "anotado_antes": res.get("anotado_anterior_utc")}
            elif res.get("marcador_visitante_local"):
                v, l = res["marcador_visitante_local"].split("-")
                real = {"local": int(l), "visitante": int(v)}
        # Estado del encuentro: «finalizado» solo con resultado en la base de la app; aplazado, cancelado… solo si el
        # calendario de ESPN lo dice; si no, «programado» (la página pasa a «Estado por confirmar» cuando llega la hora).
        if real:
            estado_ev = "finalizado"
        elif ESTADO_FUENTE.get(estado_fuente.get(f["id"], "")):
            estado_ev = ESTADO_FUENTE[estado_fuente[f["id"]]]
        else:
            estado_ev = "programado"
        # Proyección: medias del modelo. Puntos → se muestran redondeadas (etiquetadas); goles → con decimales.
        if dep in ("nfl", "basketball"):
            ml, mv, unidad = ex.get("puntos_local"), ex.get("puntos_visitante"), "puntos"
        else:
            ml, mv, unidad = ex.get("goles_local"), ex.get("goles_visitante"), "goles"
        total = ex.get("total") if dep in ("nfl", "basketball") else ex.get("goles_total")
        margen = ex.get("margen_local")
        if margen is None and ml is not None and mv is not None and dep == "football":
            margen = ml - mv
        mk = ex.get("mercados") or {}
        sc = mk.get("marcador")
        reglas = {"nhl": "Probabilidades: ganador con prórroga y tanda. Goles por equipo: media a 60 minutos; el total es el del acta (la prórroga o la tanda suman un gol).",
                  "nfl": "Probabilidades: ganador del partido, con prórroga. El empate es muy raro y el modelo lo reparte entre ambos.",
                  "basketball": "Probabilidades: ganador del partido. El modelo no separa la prórroga.",
                  "football": "Partido de liga a 90 minutos: el empate es un resultado posible."}[dep]
        avisos = []
        if not ex:
            avisos.append("Guardado con el formato anterior: la proyección de marcador no se guardó con esta predicción.")
        if f.get("fecha_aproximada"):
            avisos.append("Fecha nominal de la jornada: el día y la hora reales pueden variar, por eso no se registra.")
        elif not con_hora:
            avisos.append("Hora por confirmar: el calendario publicado solo trae la fecha.")
        if f.get("tipo") not in ("real", "previa"):
            avisos.append("Dato no real (demo o simulado).")
        aus = {}
        con_marcador = dep in ("football", "nhl")
        guardada = f.get("tipo") == "real"
        if not ex:
            c_ = "Se guardó con el formato anterior del registro, que solo conservaba las probabilidades."
            aus.update({"proyeccion": c_, "total": c_, "rango": c_, **({"marcador": c_} if con_marcador else {})})
        else:
            if dep == "football" and not sc:
                aus["marcador"] = ("Se guardó antes de que el agente conservara el marcador exacto." if "mercados" not in ex
                                   else "La app no devolvió el marcador exacto para este encuentro.")
            if dep in ("nhl", "nfl") and not mk and total is None:
                c_ = ("La app solo da el total, el marcador exacto y la banda de incertidumbre en su lista de próximos "
                      "partidos, que en la consulta del agente llega a 24 encuentros; este no estaba en ella "
                      + ("cuando se guardó." if guardada else "en esta actualización."))
                aus.update({"total": c_, "rango": c_, **({"marcador": c_} if con_marcador else {})})
            if dep == "football":
                aus["rango"] = "La app no calcula esta banda en fútbol."
        iv_pag = intervalo_mas_probable(f.get("intervalo"), [f.get("p_local"), f.get("p_empate"), pv])
        if iv_pag:
            iv_pag["metodo"] = METODO_BANDA.get(dep)
        dh = datos_hasta.get(dep) if dep != "football" else base_meta.get(f"fb_history_through_{f.get('competicion_id')}")
        dh_t = parse_t(dh) if dh else None
        calc_t = parse_t(f.get("predicha_utc"))
        if guardada:
            procedencia = "guardada_antes" if calc_t and calc_t < ini else "guardada_posterior"
        else:
            procedencia = "previa" if calc_t and calc_t < ini else "posterior"
        fuente_pred = f.get("fuente_prediccion") or (
            "libro de predicciones de la app (" + ("copiado al registro del agente al guardarla)" if guardada
                                                   else "se crea en cada corrida y no se conserva)"))
        partidos.append({
            "id": f["id"], "registro": f.get("n"), "registrada": f.get("tipo") == "real", "deporte": dep, "competicion": f.get("competicion") or LIGAS.get(dep, dep),
            "local": f.get("local") or f["evento"].split(" @ ")[-1], "visitante": f.get("visitante") or f["evento"].split(" @ ")[0],
            "abr_local": f.get("id_local") if dep in ("nhl", "nfl") else f.get("abr_local"),
            "abr_visitante": f.get("id_visitante") if dep in ("nhl", "nfl") else f.get("abr_visitante"),
            "inicio": hora_externa or f.get("inicio_utc"), "fecha": f.get("fecha_local") or (f.get("inicio_utc") or "")[:10],
            "hora_conocida": con_hora,
            "estado": estado_ev, "estado_consultado": f.get("calendario_actualizado") if estado_ev in ESTADO_FUENTE.values() else None,
            "real": real, "datos_hasta": dh_t.date().isoformat() if dh_t else None,
            "resultado": {"disponible": bool(real), "consultado": act_dep.get(dep)},
            "procedencia": procedencia,
            "historial": historial(dep, f.get("competicion_id"), dh_t),
            "p": [f.get("p_local"), f.get("p_empate"), pv],
            "intervalo": iv_pag, "ausencias": aus,
            "media": None if ml is None or mv is None else {"local": ml, "visitante": mv, "unidad": unidad,
                                                           "a_60_min": bool(ex.get("goles_a_60_min"))},
            "total": total, "margen_local": margen,
            "sigma_total": ex.get("sigma_total"), "sigma_margen": ex.get("sigma_margen"),
            "marcador_probable": ({"local": sc["local"], "visitante": sc["visitante"], "prob": sc["prob"],
                                   "a_60_min": dep == "nhl"} if sc and sc.get("prob") is not None else None),
            "p60": ([ex.get("p60_local"), ex.get("p60_empate"), ex.get("p60_visitante")] if ex.get("p60_local") is not None else None),
            "reglas": reglas, "avisos": avisos,
            "detalle": {"fuente_prediccion": fuente_pred,
                        "datos_actualizados": f.get("datos_actualizados_utc") or (None if guardada else act_dep.get(dep)),
                        "fuente_calendario": f.get("fuente_calendario") or CALENDARIO.get(dep),
                        "calendario_actualizado": f.get("calendario_actualizado"),
                        "hora_externa": bool(hora_externa),
                        "guardada": f.get("guardada_utc") if f.get("tipo") == "real" else None,
                        "calculada": f.get("predicha_utc"), "version_modelo": f.get("version_modelo"),
                        "version_datos": f.get("version_datos"), "commit": f.get("commit_app"),
                        "factores": ex.get("factores"), "faltantes": f.get("faltantes"),
                        "fiabilidad": f.get("fiabilidad"), "qb": ([ex.get("qb_visitante"), ex.get("qb_local"), ex.get("qb_supuestos")]
                                                                if dep == "nfl" and ex else None)},
        })
    for m in sin_modelo:
        ini = parse_t(m["inicio_utc"])
        if not ini or not (desde_pag <= ini <= limite_pag):
            continue
        partidos.append({
            "id": m["id"], "registro": None, "registrada": False, "sin_modelo": True, "deporte": "football",
            "competicion": m["competicion"], "local": m["local"], "visitante": m["visitante"],
            "abr_local": None, "abr_visitante": None, "inicio": m["inicio_utc"], "fecha": m["inicio_utc"][:10],
            "hora_conocida": True, "real": None, "datos_hasta": None, "procedencia": "sin_modelo",
            "estado": ESTADO_FUENTE.get(m.get("estado_espn") or "") or "programado",
            "estado_consultado": m.get("calendario_actualizado") if ESTADO_FUENTE.get(m.get("estado_espn") or "") else None,
            "resultado": {"disponible": False, "consultado": None},
            "p": [None, None, None], "intervalo": None, "media": None, "total": None, "margen_local": None,
            "ausencias": {"probabilidades": "La app no tiene modelo para esta competición.",
                          "proyeccion": "La app no tiene modelo para esta competición."},
            "sigma_total": None, "sigma_margen": None, "marcador_probable": None, "p60": None,
            "reglas": None, "avisos": [],
            "detalle": {"fuente_calendario": m.get("fuente_calendario"), "calendario_actualizado": m.get("calendario_actualizado")},
        })
    plantilla = os.path.join(raiz, "agente", "pagina.html")
    p_pag = None
    # Si la corrida falló, no se genera página: sigue publicada la instantánea anterior, que dice cuándo se generó y con
    # qué datos. Publicar una página a medias la sustituiría por algo incompleto que parece normal.
    if os.path.exists(plantilla) and not fallo_paso:
        datos = {"generado": iso(ahora), "desde": iso(desde_pag), "hasta": iso(limite_pag), "captura_hasta": iso(limite),
                 "zona": cfg.get("zona_horaria"),
                 "base": iso(parse_t(base_meta.get("updated_at"))) if base_meta.get("updated_at") else None,
                 "datos_app": {"por_deporte": {d: act_dep.get(d) for d in ("football", "nhl", "nfl", "basketball")},
                               "flujo": flujo_datos, "sin_registro": sin_registro,
                               "repo": cfg.get("repo"), "flujo_url": (cfg.get("repo") or "") + "/actions/workflows/data.yml"},
                 "partidos": partidos}
        # JSON dentro de <script type="application/json">: «</» se escapa para que no cierre la etiqueta.
        js = json.dumps(datos, ensure_ascii=False).replace("</", "<\\/")
        p_pag = os.path.join(raiz, "salida", "partidos.html")
        with open(plantilla, encoding="utf-8") as f:
            html = f.read().replace("/*DATOS*/", js)
        with open(p_pag, "w", encoding="utf-8") as f:
            f.write(html)

    # --- 10. Qué notificar y qué archivo escribir (sin duplicados)
    ya_enviado = estado.get("ultimo_resumen_fecha") == hoy.isoformat()
    enviar_resumen = not ya_enviado and not fallo_paso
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
            json.dump({"fecha": hoy.isoformat(), "generado_utc": iso(ahora), "evaluacion": evaluacion, "numericas": numericas,
                       "simulado": simulado, "nuevas": len(nuevas), "registro": len(predicciones), "en_periodo": len(en_periodo),
                       "sin_datos": len(sin_datos), "descartes": descartes, "problemas": problemas}, f, ensure_ascii=False, indent=1, default=str)
    lineas = []
    if alertas_nuevas:
        lineas.append("⚠️ " + alertas_nuevas[0] + (f" (y {plural(len(alertas_nuevas) - 1, 'aviso más', 'avisos más')})" if len(alertas_nuevas) > 1 else ""))
    if enviar_resumen:
        ev_txt = ", ".join(f"{CORTO[d]} {evaluacion[d]['n']}" for d in deportes)
        lineas.append(f"Sports Predictor · {fecha_larga(hoy)}: {plural(len(en_periodo), 'partido', 'partidos')} con predicción en las próximas "
                      f"{cfg['ventana_captura_horas']} h ({', '.join(f'{CORTO[d]} {cuenta[d]}' for d in deportes if cuenta[d])}). "
                      "Míralos en «Panorama deportivo».")
        estado["ultimo_resumen_fecha"] = hoy.isoformat()
    if p_pag:
        estado["ultima_pagina"] = {"generado": iso(ahora), "base": iso(parse_t(base_meta.get("updated_at"))) if base_meta.get("updated_at") else None}
    elif fallo_paso:
        up = estado.get("ultima_pagina") or {}
        lineas.append("La página no se actualizó: sigue la instantánea del " +
                      (hora_local(parse_t(up["generado"]), zona) if up.get("generado") else "reporte anterior") + ".")
    if not lineas:
        lineas.append("Sin avisos nuevos.")
    estado["ultima_ejecucion"] = {"inicio": a.inicio, "fin": iso(ahora_utc()), "estado": "error" if fallo_paso else "ok"}
    with open(p_estado, "w", encoding="utf-8") as f:
        json.dump(estado, f, ensure_ascii=False, indent=1, sort_keys=True)
    anexar_jsonl(p_ejec, [{"inicio": a.inicio, "fin": iso(ahora_utc()), "estado": "error" if fallo_paso else "ok",
                           "paso": fallo_paso or None, "detalle": fallo_detalle[:300] or None,
                           "predicciones_nuevas": len(nuevas), "resultados_nuevos": len(nuevos_res),
                           "avisos_nuevos": len(alertas_nuevas), "resumen_enviado": enviar_resumen}])
    resumen = {"fecha": hoy.isoformat(), "enviar_resumen": enviar_resumen, "actualizar_documento": enviar_resumen or bool(alertas_nuevas),
               "alertas_nuevas": alertas_nuevas, "notificacion": "\n".join(lineas),
               "reporte": os.path.relpath(p_rep, raiz) if p_rep else None,
               "pagina": os.path.relpath(p_pag, raiz) if p_pag else None, "partidos_en_pagina": len(partidos),
               "fila_historial": {"fecha": hoy.isoformat(), "nuevas": len(ultimas24),
                                  "evaluados": " · ".join(f"{CORTO[d]} {evaluacion[d]['n']}" for d in deportes),
                                  "avisos": "; ".join(alertas_nuevas) if alertas_nuevas else "ninguno",
                                  "tipo": "resumen" if enviar_resumen else "aviso"}}
    with open(os.path.join(raiz, "salida", "resumen.json"), "w", encoding="utf-8") as f:
        json.dump(resumen, f, ensure_ascii=False, indent=1)
    print(json.dumps(resumen, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
