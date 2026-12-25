# Lo que sigue abierto

Una sola lista. Hasta el 24 de diciembre de 2026 estaba repartida entre 36 planes y auditorías; los ya
terminados se han borrado. Su texto sigue en git: `git show 32bc227:docs/plans/<nombre>.md`.

Cada punto dice qué pasa hoy. Lo que se cierra se quita de aquí y se cuenta en el `CHANGELOG.md`.

## Decisiones del propietario

- **Apuestas en papel sin resultado.** Cuentan en los topes de exposición hasta que se liquidan. Si la
  fuente no trae nunca ese resultado (los playoffs de la MLB, por ejemplo), el banco se queda sin margen.
  Tres opciones: traer esos resultados para liquidar, una regla de política que saque de los topes lo
  vencido hace más de N días, o una anulación manual con prueba de la fuente.
- **Una apuesta de papel a un partido aplazado semanas** se liquida cuando se juega, si el proveedor mantiene su
  identificador. Muchas casas la anularían pasados uno o dos días. Falta decidir el plazo.
- **Límites de pérdida por fecha de liquidación.** Si se liquida un atraso de golpe, todo cae en el mismo
  día y bloquea el banco. Cambiarlo a la fecha del partido es política.
- **Ligas de fútbol con el plan gratuito.** Con 500 créditos, 17 ligas se refrescan poco. Con el plan de
  20.000 no hace falta tocarlo.
- **Cuántas copias se guardan.** 14 diarias (decidido el 24-dic). Una retención por niveles ocuparía menos.
- **Comprimir las copias.** Las 14 copias sin comprimir ocupan unos 16 GB. Guardadas con gzip (menos la
  última), unos 3,5 GB. No quita ninguna copia, pero toca la restauración: pide su propia revisión.
- **Copias fuera del ordenador.** Es configuración (`BACKUP_S3_*` en `.env`); el doctor lo avisa.

## Modelos y dinero (con `quant-reviewer`)

- **El panel de fútbol ordena por ventaja sobre el precio.** La NFL ordena por probabilidad porque su modelo es peor que
  el cierre: ordenar por discrepancia pone arriba donde es más probable que el modelo se equivoque. Medido el 25-dic, al
  fútbol le pasa lo mismo (`web/src/lib/picksNucleo.ts`, `basis`). Decide el propietario.
- **La mezcla del fútbol con el mercado sigue apagada** porque se estudió con una base sin cuotas (septiembre de 2026). La
  publicada ya las trae: `study:postprocess` podría ajustar el peso, por el registro de experimentos y con versión nueva.
- **Argentina no tiene medida propia.** En el ensayo (2.498 partidos, 2020 a 2025), el modelo 1,066, el Elo básico 1,074
  y el mercado 1,053, pero se queda corto en los empates (predice cerca del 29 % y son el 32 %). Con la base ya
  publicada hay que compararlo con una constante hecha con las tasas de la propia liga.
- **Un club con dos ids en una apuesta de papel abierta** puede contar aparte en el tope por equipo hasta que se liquide.
- **El texto del motor de confianza** (`server/src/trust/`) sigue en español con la interfaz en inglés. Las
  razones se guardan como texto en `prediction_assessments.reasons` (tabla inmutable) y
  `trust/decision.ts` las clasifica por ese texto. Hacerlo bien pide una columna de códigos y reconocer
  las filas de antes. Es del tamaño de una fase.
- **La edad del precio** en Destacados.
- **El ROI del banco y el de las estrategias** usan denominadores distintos para las `cancelled` antiguas.
- **El aviso de deriva compara cada deporte con una sola referencia.** La del baloncesto (0,592) se midió con
  una historia mucho mayor que la publicada. Con cien partidos solo de la NBA, avisaría sin motivo un 13 % de
  las veces (2,5 % sería lo normal); con los universitarios, casi nunca. Un aviso de más solo reduce el
  importe a la mitad. Pide una referencia por liga, en un cambio propio.
- **La reproducción histórica de estrategias** no aplica el límite diario (`hoy: 0`), a propósito.
- **Dos reglas para la misma probabilidad.** Destacados y «Hoy» leen la primera predicción registrada, porque
  actúan al publicar; el explorador, la última instantánea, con su hora. La ficha dice las dos cuando
  difieren (decisión del propietario).

## Datos (con `data-guardian`)

- **Clubes duplicados en pasadas incrementales** ([nocturno-datos](plans/nocturno-datos.md), F2 y F3). Si
  football-data publica un club antes que openfootball, puede quedar con dos ids hasta reconstruir. El
  nocturno siempre parte de cero.
- **Sin ver con la fuente real** (24-dic): los resultados diarios de la API de la MLB, porque la temporada había acabado,
  y los avisos por Telegram y correo. ESPN, football-data y Retrosheet se comprobaron en un ensayo del flujo de datos.
- **La ATP está parada desde el 17 de enero de 2026** y no hay otra fuente gratuita que la app pruebe sola
  ([FUENTES.md](FUENTES.md)).
- **La NBA de la fuente de reserva usa otros ids** («celtics» por «boston-celtics»). Solo pasa en una base creada sin
  acceso a ESPN: cuando ESPN vuelve, un partido ya registrado queda dos veces y la primera fila no se resuelve. Lo
  arreglaría una tabla fija de los 30 equipos en la reserva.
- **El abridor de la MLB usa su historial de Retrosheet**, y sus salidas de la temporada en curso se guardan en
  otra fila: su nota no aprende de este año hasta que Retrosheet publica la temporada.
- **En una doble jornada de la MLB**, los dos partidos reciben los abridores del segundo: el feed los da con la
  misma fecha y los mismos equipos.
- **Vitória de Guimarães** se queda sin predicción: sin «SC» su nombre es el mismo que el del Vitória de Setúbal.
- **Un partido cambiado de día** solo se sigue si el proveedor de cuotas mantiene su identificador
  (`server/src/emparejar.ts`). Si no, se queda pendiente: no se adivina cuál es. El doctor los enseña.
- **Una doble jornada de la MLB que empieza entre las 15:30 y las 18:00 del estadio** se queda pendiente: el
  archivo guarda el número del partido, no la hora, y a esa hora puede ser cualquiera de los dos.
- **Dobles jornadas de la MLB ya resueltas con el otro partido del día** por el código de antes del 24-dic: no se
  corrigen solas (el repaso solo mira otros días). No se sabe si hay alguna.
- **`npm run auto`, `update-data` y `fetch-data --force` no toman el candado de la carpeta.** Con la app
  abierta en una ventana, `auto` puede caer a `update-all`, que vacía tablas del tenis bajo el servidor.
  Con el servicio de macOS, `auto` ya se niega.
- **`fetch-data --force`** pasa `player_ids` de la historia local con `INSERT OR REPLACE`: si los ids locales
  y los de la release no coinciden, dos jugadores podrían acabar con el mismo.
- **Abrir por primera vez una base sin migrar desde varios procesos a la vez** puede fallar con «database is
  locked». Sin pérdida: se repite.
- **Restaurar un libro mayor de antes de la migración 27** vuelve a tomar los ajustes de la historia de ese
  momento.

## Servidor y operación

- La prueba de carga abre 50 conexiones en directo a la vez: una sola pausa del servidor en ese momento puede hacerla
  fallar en la CI sin que haya nada lento (en las demás rutas se arregló el 25-dic pidiendo más veces).
- El freno de ritmo de las cuotas compara el mes en UTC y cuenta los días en hora local.
- Una liga que falla siempre deja el deporte como «viejo» hasta que empiezan sus partidos. El tope diario
  acota lo que gasta.
- Si una respuesta vacía de The Odds API cobra créditos, y qué día se renueva el plan, no se ha podido
  comprobar en su documentación.
- `versionsFor` calcula la versión del modelo una vez por proceso: tras actualizar el código hay que
  reiniciar (`npm run go` ya lo hace).
- Un `PATCH` a mano con `payout: null` deja un cashout sin importe (el formulario no puede hacerlo).
- El `fsync` de la carpeta de copias ignora cualquier error, no solo «no se puede en este sistema».

## Interfaz

- **En el móvil, el error de un campo** (el importe de un cashout, por ejemplo) sale junto al campo, lejos del botón
  de guardar: hay que subir para verlo. Convendría llevar la vista al primer campo con error.
- **Cambiar el partido de una apuesta enlazada** vacía su hora aunque se hubiera corregido a mano otro día. Se ve
  vacía antes de guardar.
- Las vistas guardadas, la densidad y la zona viven en cada navegador. Llevarlas a la cuenta pide una tabla.
- El enlace de una apuesta a su instantánea no viaja por CSV: en otra instalación ese id no existe.
- **Props de la NBA:** no hay una fuente de estadísticas de jugadores gratuita, legítima y alcanzable
  (`stats.nba.com` no permite la ingesta automática, `balldontlie` limita el plan gratuito y
  Basketball-Reference prohíbe el rastreo). El interruptor queda reservado.
