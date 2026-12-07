# Agente de calidad de Sports Predictor

Esta rama es independiente del código de la app (no comparte historia con `main`). Guarda el
registro verificable de las predicciones y los reportes diarios de calidad. **No recomienda
apuestas, no calcula importes y no toca ninguna cuenta de apuestas.**

## Qué hace cada corrida (`agente/ejecutar.sh`)

1. Baja la app (rama `main`) y la base publicada `data-latest`, y comprueba su SHA-256.
2. Arranca el servidor de la app solo en la máquina de la corrida, **sin `ODDS_API_KEY`** (0
   peticiones a The Odds API), sin datos demo y sin canales de notificación. Le pide los próximos
   partidos de NHL y NFL; la app calcula y registra sus predicciones como siempre.
3. `agente/informe.py` guarda en `registro/predicciones.jsonl` las predicciones de las próximas
   36 h que la app registró **antes del inicio**, con fecha, versión del modelo, de la
   configuración, de la calibración y de los datos, y el commit de la app. Cada línea lleva la
   huella SHA-256 de la anterior: si alguien cambia o borra una línea vieja, el siguiente reporte
   lo avisa.
4. Anota los resultados reales en `registro/resultados.jsonl`, evalúa (acierto, Brier, log loss y
   calibración contra «el local gana con su frecuencia histórica») y escribe
   `reportes/AAAA-MM-DD.md`.
5. Sube los cambios a esta rama. Solo añade; nunca usa `--force`.

Cada corrida, buena o fallida, deja una línea en `registro/ejecuciones.jsonl`.

## Avisos sin duplicados

- Un resumen por día (hora de Vancouver): `estado.json` guarda la fecha del último enviado. Una corrida sin nada nuevo no escribe reporte ni notifica; un aviso nuevo va en su propio archivo (`AAAA-MM-DD-aviso-HHMM.md`).
- Un aviso solo se notifica la primera vez que aparece. Si sigue activo no se repite; cuando se
  resuelve, el reporte lo dice una vez.
- Avisos posibles: fallo de un paso, base publicada vieja (más de 36 h), partidos sin
  predicción, resultados que no llegan (más de 48 h), registro modificado, datos demo y un cambio
  de rendimiento fuera del azar (con al menos 50 casos recientes y 100 anteriores).

## Datos reales, simulados y demo

- **Real:** predicciones guardadas antes del partido y resultados de la base publicada.
- **Simulado:** el backtest de la app (`experiments/walkforward`), solo como referencia y en su
  propia tabla.
- **Demo:** nunca se usa. Si la app respondiera con datos demo, no se guarda nada y se avisa.

## Probarlo a mano

```bash
SIN_PUSH=1 bash agente/ejecutar.sh   # no sube nada
cat salida/resumen.json
```

## Límites conocidos

- Solo NHL y NFL: el resto de deportes necesita ESPN, MLB o The Odds API en vivo.
- Si no hay corrida en un día, esos partidos quedan sin predicción; no se rellenan después.
