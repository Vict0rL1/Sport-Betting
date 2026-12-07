#!/usr/bin/env python3
"""Convierte el texto que devuelve agente/espn_calendario.js en agente/calendario_futbol.json.

Uso: calendario.py --texto archivo.txt --sha256 <hash del navegador> --consultado <ISO> --desde <ISO> --hasta <ISO>

Solo escribe el calendario si el SHA-256 del archivo coincide con el que calculó el navegador (la copia
es exacta) y cada línea tiene el formato esperado. Si algo no cuadra, sale con error y deja intacto el
calendario anterior.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import sys

LINEA = re.compile(r"^\d+\|[a-z0-9.]+\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z\|[^|]+\|[^|]+\|[N-](\|STATUS_[A-Z_]+)?$")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--texto", required=True)
    ap.add_argument("--sha256", required=True)
    ap.add_argument("--consultado", required=True)
    ap.add_argument("--desde", required=True)
    ap.add_argument("--hasta", required=True)
    ap.add_argument("--salida", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "calendario_futbol.json"))
    a = ap.parse_args()
    crudo = open(a.texto, "rb").read()
    sha = hashlib.sha256(crudo).hexdigest()
    if sha != a.sha256.strip().lower():
        print(f"El texto copiado no coincide con el del navegador (SHA-256 {sha}); el calendario anterior se mantiene.", file=sys.stderr)
        return 1
    lineas = crudo.decode("utf-8").splitlines()
    malas = [i + 1 for i, l in enumerate(lineas) if not LINEA.match(l)]
    if malas or not lineas:
        print(f"Formato inesperado en las líneas {malas[:5]}; el calendario anterior se mantiene.", file=sys.stderr)
        return 1
    partidos = []
    for l in lineas:
        i, liga, t, local, visitante, neutral, *resto = l.split("|")
        p = {"id_espn": i, "liga_espn": liga, "inicio_utc": t.replace("Z", ":00Z"), "local": local,
             "visitante": visitante, "neutral": neutral == "N"}
        if resto:
            p["estado"] = resto[0]  # estado de ESPN al consultar (programado, aplazado, cancelado…)
        partidos.append(p)
    norm = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00")).strftime("%Y-%m-%dT%H:%M:%SZ")
    cal = {"fuente": "calendario de ESPN (site.api.espn.com, scoreboard por liga y día)",
           "metodo": "leído en el navegador integrado con agente/espn_calendario.js y copiado aquí; el texto copiado "
                     "coincide byte a byte (SHA-256) con el del navegador",
           "consultado_utc": norm(a.consultado), "desde": norm(a.desde), "hasta": norm(a.hasta),
           "formato_texto": "id_espn|liga_espn|inicio_utc|local|visitante|N si campo neutral|estado de ESPN",
           "sha256_texto": sha, "partidos": partidos}
    tmp = a.salida + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cal, f, ensure_ascii=False, indent=1)
    os.replace(tmp, a.salida)
    print(f"Calendario actualizado: {len(partidos)} partidos entre {cal['desde']} y {cal['hasta']}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
