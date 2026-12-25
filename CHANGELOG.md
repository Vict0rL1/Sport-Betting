# Cambios

Cada cambio termina con tests, `verify:data`, typecheck, lint y build en verde; las cifras de antes y
después van aquí cuando cambian. Los planes que citan las entradas antiguas (`docs/plans/phase-*`,
`fixes-*`, `auditoria-*`…) se borraron el 24-dic: `git show 32bc227:docs/plans/<nombre>.md`.

## El fútbol deja de apostar en papel (2026-12-25)

- **El modelo de fútbol acierta menos que las cuotas de cierre**, y la regla del proyecto para eso es no apostar, como
  en la NFL. No se aplicaba porque `study:calibration` daba por hecho que no había cuotas históricas de fútbol, y
  football-data trae el cierre de Pinnacle: medido en 30.594 partidos, +0,0232 de log loss (la NFL, +0,0161).
- El banco de papel deja de apostar en **todas** las ligas de fútbol (decisión del propietario). Las predicciones no
  cambian y las apuestas de papel ya colocadas se liquidan como siempre. El resumen del banco da el motivo.
- Donde una tarjeta o la ficha decían que se apostaría, y en la sugerencia de importe de «Mis apuestas», se dice que el
  banco no apuesta en ese deporte y por qué. También en la NFL, donde faltaba.
- El panel de fútbol decía que el modelo «nunca se ha medido contra las cuotas de cierre», y la NFL, que era el único
  deporte que se podía medir. Un test compara ahora esos textos con `experiments/calibration.json`.
- Un partido de fútbol o de la NFL ya no lanza el aviso «pasa a BET» ni sale «con valor» en el resumen del día.
- La prueba de carga de la CI pide 200 veces cada ruta en vez de 60, con los mismos límites: con 60, una sola pausa del
  servidor la hacía fallar (268 ms en una ruta que tarda 2,4). Una ruta lenta de verdad sigue fallando.
- `npm run verify:data` falla si hay miles de cuotas de cierre de fútbol y ningún veredicto contra ellas.
- Hacen falta 1.000 cierres y una diferencia mayor que el ruido para decir que un modelo le gana al mercado, también en el
  tenis; con menos, el freno que ya estaba se queda. Antes bastaba un partido acertado para quitarlo.
- En fútbol, la etiqueta verde «Value» de la tarjeta pasa a «Discrepa», en gris, como en la NFL, y la explicación no dice
  «posible value». El aviso de la ficha decía que el modelo usa las cuotas, y no las usa.

## Argentina vuelve, y la Liga MX deja de contar partidos dos veces (2026-12-24)

- **Argentina no tenía un resultado desde marzo de 2020.** football-data ya no llama a la liga «Primera División».
  Ahora se leen «Liga Profesional» y «Copa de la Liga Profesional», que de 2020 a 2024 fue media temporada con los
  mismos clubes: 3.674 partidos, hasta el 12 de diciembre. Vuelve a haber predicciones y apuestas de papel. Si un
  fichero trae torneos que no se leen, la ingesta lo dice.
- **Liga MX: siete clubes estaban partidos en dos** («Toluca» y «Deportivo Toluca», «Queretaro» y «Gallos Blancos»…)
  y 626 partidos contaban dos veces en las valoraciones. football-data fecha en hora británica, un día después, y el
  emparejado por fecha se confundía. Ahora dos nombres con el mismo calendario son un club
  (`server/src/football/ingest/clubesDoblados.ts`). En las otras 14 ligas no une nada.
  - El backtest de la Liga MX pasa de 1,0263 a 1,0298. No es peor: el número de antes puntuaba partidos repetidos,
    el segundo ya con el resultado aprendido. En los mismos partidos no hay diferencia (+0,0003).
- «Colon Santa FE» y «Colon Santa Fe» son un club: dos grafías que solo cambian en mayúsculas o acentos ya no se
  descartan entre sí.
- Un club que se sigue se sigue siguiendo aunque cambie de id al unir sus dos nombres.
- `npm run verify:data` avisa de clubes dobles, partidos repetidos y cruces en los que las fuentes no dan el mismo
  marcador (hay dos, de la Liga MX: Monarcas–América de 2019 y Atlas–América de 2021).
- «¿Acertó?» enseñaba dos veces un partido si su fila del archivo se había rehecho, que en el baloncesto pasa en cada
  actualización. Ahora sale una.
- **El flujo de datos se puede ensayar entero:** lanzado sin publicar, deja la base para mirarla (también si una
  comprobación falla) y mide los modelos con ella. El primer ensayo evitó parar otra vez la publicación.
- Referencias de «Backtests nocturnos» renovadas para el fútbol, el baloncesto y el béisbol: cambia la muestra
  (Argentina, los playoffs de la NBA, la MLB de 2026), no el modelo.

## Revisión de toda la aplicación (2026-12-24)

Lo más importante:

- **Un partido podía recibir el resultado de otro.** Las predicciones y las apuestas de papel se resolvían con
  el partido más cercano de los mismos dos equipos, también el de ayer y antes de empezar el suyo.
  - Con ocho días reales de la MLB: 70 de 98 con el marcador equivocado y 33 con el ganador equivocado. Ahora,
    0 de 88.
  - En la MLB era casi seguro (el 65 % repite rival al día siguiente); en la NBA, la NHL y el tenis, un 3 %.
  - Un solo módulo decide qué partido es (`server/src/emparejar.ts`): nunca antes de empezar, el día exacto en
    la zona de cada archivo, y si hay duda se queda pendiente. Lo usan los resolutores y las tarjetas. Con el
    archivo real, 55.008 partidos y ninguno mal emparejado; quitando el suyo, ninguno de la NBA, la NHL, la MLB
    o la NFL coge otro.
  - Las predicciones que ya llevaban el resultado de otro partido vuelven a pendiente y se resuelven con el
    suyo; queda anotado cuáles eran y qué marcador tenían (`ingestion_runs`, `resultados:corregidos`). Las
    apuestas de papel ya liquidadas no se reescriben: `npm run doctor` dice cuántas hay.
  - El primer partido de una doble jornada de la MLB se guardaba como si fuera suelto; ahora, como en Retrosheet.
  - Un walkover de tenis anula la apuesta y no puntúa. Antes la ganaba o la perdía.
  - En la MLB, la clave del partido lleva el día de Nueva York: la noche del sábado y el mediodía del domingo
    compartían clave. Cambiado con la temporada cerrada.
- **La copia diaria congelaba la app dos minutos y medio** con un libro mayor de 1,25 GB, y la simulación de
  temporadas, otro medio minuto. Corren en su propio proceso (`server/src/scheduler/proceso.ts`): con las dos a
  la vez, la peor respuesta es de 23 ms, y la app se para en 0,1 s en vez de que haya que matarla.
  - Una copia solo tiene nombre de copia después de restaurarse de prueba, y los restos de una copia cortada
    se quitan solos.
- **Destacados tardaba de 10 a 14 s en cada visita**, con todo lo demás esperando. Ahora, 1,2 s la primera y al
  momento las siguientes. Diagnóstico, de 1 s a 2 ms; desplegar una apuesta propia, de 1,7 s a 0,08 s.
- **La base publicada llevaba parada desde el 13 de diciembre.** Houston Comets entró en la lista oficial de
  la WNBA antes de jugar; «ningún equipo sin partidos» falló, y con ella la publicación de los siete
  deportes. Una franquicia nueva de una liga cerrada ya no es un error. Sí lo siguen siendo una franquicia
  partida en dos ids y más de dos «nuevos» a la vez (`server/src/audit/equipos.ts`).
- **«Backtests nocturnos», en rojo desde al menos el 3 de noviembre, sin que ningún modelo empeorara.**
  Comparaba el baloncesto y el fútbol con una muestra distinta (85.562 partidos frente a 8.346). La
  referencia es ahora la medida en la base publicada (`experiments/backtest_publicada.json`); si la muestra
  cambia más de un 10 %, lo avisa en vez de comparar, y si no compara nada, falla.
- **Tenis en vivo: de 5.898 ms a 7,6 ms por punto**, con el mismo número hasta el último bit. Cada marcador
  se recalculaba miles de veces y el servidor entero esperaba (`server/src/live/markov.ts`).
- **Diagnóstico ya no para el servidor.** Las evaluaciones de la NHL (7,5 s) y la UFC (2,8 s) se calculan en
  otro hilo. Mientras tanto, la peor respuesta de `/healthz` es de 10 ms.
- **Dependencias al día: de 18 vulnerabilidades (4 críticas) a 0.** Suben de versión mayor nodemailer 11,
  `@fastify/swagger-ui` 6 y csv-parse 7. TypeScript 7, Vite 8, React Router 8 y otras se dejan: no cierran
  ninguna vulnerabilidad y rompen compatibilidad.
- **La frase y las barras decían favoritos distintos.** «Gana Houston» encima de Filadelfia 55 % – Houston 45 %:
  la frase salía del cálculo crudo, no de lo publicado (`server/src/prediction/veredicto.ts`). Pasaba en la NFL
  y en el fútbol siempre, y en los demás cuando el favorito había cambiado desde que se publicó.
- **«1.000» se guardaba como 1** en una apuesta a mano, en el CSV y en el banco personal. «1.000,50» se entiende
  y «1.000» a secas se rechaza diciendo por qué.
- **CLV:** el de las señales podía medirse con un precio anterior a la propia señal, y el de una apuesta propia,
  con otro partido de la serie. El ROI del banco contaba como arriesgado lo devuelto. El beneficio del banco
  perdía a veces un céntimo.
- **`npm run odds:retention` se niega con la app en marcha:** a la vez, una descarga de cuotas ya pagada se
  perdía. Y ya no se queda sin memoria al archivar más de 1,2 millones de filas.
- `npm run doctor` avisa si no hay sitio para la próxima copia.
- Las fechas de las fichas de jugador, luchador y equipo salen legibles («10 nov 2025»), y las correlaciones de
  «Mis apuestas», agrupadas y traducidas.
- **Ajustes que no se podían leer se pisaban con los valores por defecto** al cambiar cualquier otro, y el
  banco personal se perdía. Ahora se niega (409) y no toca lo guardado.
- **Un cambio de trabajo rechazado se aplicaba a medias:** con la cadencia inválida, el trabajo ya quedaba
  apagado.
- `GET /api/points` con un circuito que no existe contesta 400, no «trae más datos» (503).
- La copia que deja una restauración interrumpida (`data/.restaurar-*`) no entra en la imagen de Docker.
- Las pruebas de cuotas fallaban los días 1 y 2 de cada mes (el ritmo del plan, visto adelantando el reloj).

De dónde salen los datos:

- **No se apuesta en una competición sin su temporada actual.** Argentina acaba en marzo de 2020 y salía «al día»
  gracias a la Premier. Ahora cada liga responde por su fecha, y si falta más que su pausa más larga desde 2021
  más 30 días, no hay apuesta (`server/src/trust/archivo.ts`). Ese día frenaba Argentina, la ATP (parada desde el 17
  de enero) y la MLB. Una fecha de selecciones ya no cuenta como archivo viejo.
- **Baloncesto universitario: otra universidad con el mismo apodo.** Texas A&M se leía como New Mexico State y
  Jackson State como Auburn. Si el nombre no se reconoce con seguridad, el partido se queda sin predicción.
- **Baloncesto: si ESPN fallaba a medias, se borraba el historial de la liga** y la pasada se daba por buena.
  Ahora conserva lo guardado y lo anota. La NBA tampoco pasa a la fuente de reserva si llama a los equipos de otra
  forma: quedaban predicciones de 50 % en el libro mayor. También se piden los playoffs y el torneo universitario, que faltaban;
  de cuatro en cuatro equipos.
- **MLB: ni un partido de 2026 en la base publicada.** La petición no traía la abreviatura del equipo (la causa
  más probable: esa fuente no se alcanza desde aquí). Se pide el equipo y, si falta, vale su número. Si llegan
  partidos acabados y no se puede guardar ninguno, la actualización falla a la vista.
- **MLB: abridores anunciados que se perdían** en 14 equipos y con cualquier acento en el nombre.
- **Los Athletics eran dos equipos** desde que Retrosheet les cambió el código en 2025, y faltaban sus 81 partidos
  de casa. Vuelven a ser uno; lo guardado se une solo en la siguiente pasada. Cuando Retrosheet publica una
  temporada, sustituye a lo que trajo la MLB durante el año.
- **La MLS, el Brasileirão y las cuotas de cierre de la temporada en curso** se quedaban congelados en la primera
  descarga. Se vuelven a pedir en cada pasada; si la web falla, sigue la última copia buena.
- Hoffenheim, Mainz, Elversberg, LA Galaxy, D.C. United, Sporting, Braga y Atlético Mineiro se reconocen con la
  grafía de las casas. `npm run doctor` lista los equipos con cuotas que no se encuentran.
- Toda descarga tiene un límite de tiempo: una conexión colgada ya no retiene la actualización.

La web:

- **Partidos y Archivo:** se puede corregir la búsqueda por el medio y escribir deprisa sin perder letras, y se
  puede escribir una fecha con el teclado (antes el campo se borraba solo).
- **Una apuesta podía quedar atada a otro partido** al escribirlo a mano o al editarla, y con la probabilidad de la
  otra selección. Ahora solo lleva la clave, la hora, la probabilidad y la estimación de lo que dice
  (`web/src/lib/origenApuesta.ts`).
- **«Editar» con otra apuesta abierta guardaba los datos de la primera encima de la segunda.** Ahora carga la que se
  pulsa.
- **«Cashout» no se podía registrar:** el formulario no tenía dónde poner lo que devolvieron. Ya lo pide.
- «Reintentar» en Líneas, Archivo, Bandeja e Informes; si falla «Ver más», se quedan los avisos que ya se leían.
- Si el servidor rechaza una apuesta, no la liquida o no la borra, se dice por qué, al lado.
- Cambiar de liga mientras se actualiza ya no trae los partidos de la anterior.
- Ajustes: un valor rechazado no borra el formulario; «Guardado.» sale solo si se guardó; ocultar un deporte
  cambia el menú al momento.

Uso diario y seguridad:

- **`npm run go` no puede dejar la app rota si se corta internet:** guarda lo instalado, lo devuelve si falla, y
  repara una actualización a medias. Tampoco reinstala sin motivo.
- Con la app en segundo plano, `go`, `phone`, `demo`, `ahorro`, `update-all` y el doctor dan el comando que
  funciona. Fuera `npm run seed:bb`, que apuntaba a un fichero que no existe.
- **Los avisos de un trabajo fallido no salían** (Telegram, webhook, correo): el programa se cerraba antes. Y
  Telegram va en texto plano, porque un guion bajo en el error hacía que lo rechazara. Todos los canales tienen un
  límite de 15 segundos.
- **Las pruebas podían mandar correos de verdad** si el `.env` tenía el correo configurado. Ya no usan ningún canal.
- Cada código del segundo factor abre una sola sesión; el límite de intentos cuenta la red IPv6 entera, no cada
  dirección; el escáner de secretos lee los ficheros con ñ o tildes y las claves en JSON.
- La publicación diaria tiene 60 minutos en vez de 30.

- **Documentos:** 35 borrados (33 planes ya terminados y los dos «PROMPT»). Lo que seguía abierto en ellos
  está en `docs/PENDIENTES.md`. Doce enlaces rotos arreglados en los que quedan. También sale un guion de
  estudio que nada usaba (`_promo.ts`).

## Las cuotas vuelven solas al usar la app (2026-12-06)

- **Lo que veía el propietario:** tras un día sin usar la app, las cuotas desaparecían y había que volver
  a la terminal y correr `npm run odds`.
- **Las causas, comprobadas en el código:**
  - `npm run odds` pide como manual y se salta el freno de ritmo mensual; el ciclo de fondo no;
  - el ciclo era un solo temporizador: un fallo temporal esperaba el intervalo entero (12 h con el
    `AUTO_REFRESH_MINUTES=720` que traía el `.env.example`);
  - el tenis vaciaba su tabla antes de preguntar y ponía la demostración en una pasada frenada o sin red.
- **Ahora:**
  - un latido por minuto mira el reloj de pared y corre el ciclo cuando vence, también al despertar el
    equipo; lo que falle dentro no lo desarma (`server/src/odds/programador.ts`);
  - al abrir la app o volver a su pestaña, los deportes con cuotas de más de 60 min se piden otra vez, una
    vez para todas las pestañas (`POST /api/cuotas/al-dia`). Se salta el ritmo mensual, no la reserva, y
    tiene un tope diario (1 % del plan). Mirar el estado nunca pide nada;
  - fallos temporales: reintentos a los 2, 4, 8, 16 y 32 min, y luego el ritmo normal. Clave inválida o
    sin créditos no reintentan deprisa;
  - una petición por deporte a la vez para el ciclo, ↻ y las pestañas; el estado vive en la base (un
    reinicio con las cuotas frescas no gasta);
  - una lectura del cupo de otro mes ya no frena (ni el ritmo ni la reserva). data-guardian señaló que el
    listado gratuito ya relee el cupo en cada pasada: probablemente no era la causa;
  - el tenis conserva sus partidos reales cuando no pudo preguntar, y su hora solo se mueve si renovó algo;
  - cada pestaña dice bajo «Actualizar» si sus cuotas están actualizándose, al día, viejas (más de 6 h, el
    umbral con el que el banco de papel no apuesta), sin mercado, en pausa por el presupuesto o con error
    del proveedor (y cuándo se reintenta), con la hora de las últimas reales; la píldora lo resume. Las
    nuevas se cargan solas;
  - `npm run doctor` avisa de un `AUTO_REFRESH_MINUTES` fijado por encima de lo que permite el plan y
    enseña el umbral y el tope de «al usar»; el `.env.example` ya no fija 720.
- **Configuración nueva:** `CUOTAS_AL_USAR_MINUTOS` (60; 0 lo apaga) y `CUOTAS_AL_USAR_TOPE_DIA` (vacío =
  1 % del plan). Consumo estimado y supuestos en `docs/CUOTAS.md`.
- **Revisiones, todo arreglado con su test:**
  - security-reviewer (5 bajos): un freno del propio tope se repetía en cada visita; ↻ heredaba ese freno;
    ↻ pasaba a dejar una fila de ingesta y a dar 500 si fallaba el histórico (vuelve a ser como antes); con
    `AUTO_REFRESH_MINUTES=0` el latido aún reintentaba; la clave podía quedar en el texto de un error que
    repitiera la URL (anterior; ahora se tacha).
  - quant-reviewer (5 medios, 4 bajos): el ciclo se saltaba lo renovado en medio intervalo y el banco
    apostaba precios de horas (ahora 15 min); lo de «al usar» echaba al fondo y al cierre (ahora va aparte);
    el plan pequeño se vaciaba (techo mensual: el plan menos el 60 % y la reserva; 175 en el de 500, y la
    cuenta vuelve a cero cuando el proveedor renueva); un deporte salía «al día» con una liga de hace 10 h
    a la vista (ahora cuenta el precio más viejo); la reserva se fiaba de una lectura de otro mes; un ciclo
    a medias medía el gasto; el tope se cobraba en peticiones fallidas; un texto de pausa daba el consejo
    equivocado; un test intermitente.
  - data-guardian (6 medios, 10 bajos; nada bloqueante, ninguna fila del libro mayor se reescribe): un
    deporte que fallaba antes de preguntar cortaba el ciclo; una petición colgada congelaba el latido (ahora
    se corta a los 30 s); un fallo al guardar el histórico hacía pagar reintentos; un reintento a mitad de un
    reinicio se repetía; una hora en el futuro lo congelaba todo; SIGTERM no paraba el latido; el estado del
    programador y lo gastado «al usar» pasan al libro mayor; la transacción del tenis, `IMMEDIATE` y sin
    copiar filas; en la segunda vuelta, un ciclo que no empezó contaba como completo, la petición de
    abridores de la MLB no tenía tiempo máximo, un reintento con fecha absurda bloqueaba «al usar», y las
    claves pasan a `programador-cuotas:` (con `cuotas:` saltaba la comprobación de la historia publicada).
    También ui-tester (168 cargas: 7 estados, 1280/390/320, claro/oscuro, es/en; sin bloqueantes): la píldora
    decía «Datos al día» mientras un deporte se actualizaba con precios viejos a la vista; sin red, un «al
    día» guardado por el service worker no envejecía (ahora se recalcula en el navegador); el aviso
    empujaba la página al aparecer (guarda su línea mientras carga). Y al cerrar: Destacados, Mi selección y
    Partidos avisan también si las cuotas de algún deporte no son actuales; una pestaña que sigue abierta
    tras dormir el equipo cuenta como «volver» (foco, `pageshow` y un salto del reloj); la renovación del
    plan solo se da por buena si el `used` del proveedor cae a menos de la mitad, y no tira una respuesta
    pagada si el libro mayor está ocupado (data-guardian). Quedan anotados en el plan: la retención de `ingestion_runs`, el mes en UTC y el día en
    hora local del freno de ritmo, y que una clave inválida en `/sports` se reintenta (es gratis).
- **Tests (todos con el proveedor simulado y reloj simulado; ninguna espera real de 24 h):**
  `odds/programador.test.ts` (arranque, vuelta tras 25 h, fondo frenado y app abierta, reinicio con caché
  fresca y caducada, sin red y recuperación, 500, fin de los reintentos, sin mercado, pestañas + ↻ + ciclo a
  la vez, `npm run odds` desde otro proceso, clave inválida), `odds/alDia.ruta.test.ts` (HTTP),
  `oddsQuota.test.ts`, `ingest/odds.test.ts`, `doctor/checks.test.ts` y `web/src/lib/textoCuotas.test.ts`.

## Las cuotas reales ya no se cambian por las de demostración (2026-12-04)

- **Lo que veía el propietario:** con la clave bien puesta y cuotas reales en el baloncesto, la NFL, la NHL
  y la UFC, el fútbol enseñaba «partido de demostración».
- **La causa,** en el fútbol, el baloncesto y el béisbol, que piden sus cuotas liga a liga:
  - una pasada sin precios borraba los partidos reales y ponía los de demostración. Pasaba cuando la app
    se frenaba sola para no pasarse del plan (el fútbol, con 17 ligas, es lo que más gasta) o cuando el
    proveedor no contestaba;
  - en una pasada a medias, las ligas frenadas perdían sus partidos.
- **Ahora no haber preguntado no es saber que no hay partidos.** Una liga sin información nueva conserva
  sus partidos reales, con su hora de actualización, que la pantalla y la capa de confianza leen. Solo se
  renuevan las ligas que contestaron, o que el proveedor ya no ofrece. La demostración solo sale si no hay
  nada real que conservar (o no hay clave), y nunca se mezcla con lo real. La hora del último refresco
  solo se mueve si algo se renovó.
- Ayudas comunes en `freshness.ts` (`ligasSinRenovar`, `podarConReales`).
- Tests en `football/ingest/odds.test.ts` (5 nuevos), `basketball/ingest/odds.test.ts` y
  `baseball/ingest/odds.test.ts`. El tenis tiene otra estructura y está fuera de temporada: queda anotado.
- **Revisión de data-guardian, arreglado con su test:**
  - **Medio:** una liga quitada de la configuración se «conservaba» para siempre y se seguía prediciendo.
    Ahora solo se conservan las configuradas, y todo lo demás se poda.
  - **Bajo:** la causa se borraba aunque todo se hubiera conservado. Ahora sobrevive, y `npm run odds`
    dice «sin renovar», con su causa, en vez de «✓ 0 partidos».
  - **Bajo:** una pasada que no escribió nada dejaba una muestra de latencia.
  - **Bajo:** el béisbol apuntaba 0 abridores sin haberlos pedido.
- **Revisión de quant-reviewer, arreglado con su test:** un precio conservado puede tener días.
  - El banco de papel lo apostaba si la última evaluación, de cuando el precio era fresco, seguía valiendo.
  - Una estrategia con `confianza: false` lo apostaba siempre.
  - Ninguno apuesta ya un precio más viejo que `abstencion.precioViejoHoras`, el umbral de la política
    (6 h), que la capa de confianza ya usaba: `horasDePrecioViejo` en `paper/bankroll.ts` y en el
    laboratorio de estrategias. Tests en `paper/precioViejo.test.ts` y `paper/precioViejoUmbral.test.ts`
    (7 h no, 5 h sí: la barrera va atada al umbral).
  - Ojo al comparar estrategias: con el refresco cada 12 h, una con `confianza: false` ya apostaba
    precios de 6 a 12 h, y ahora no. Las comparaciones entre `confianza: true` y `false` cruzan este cambio.
- **Queda abierto (anotado en el plan):**
  - la hora del último refresco de un deporte, tras una pasada a medias, y el `MAX(updated_at)` del doctor
    esconden una liga conservada;
  - Destacados no enseña la edad del precio;
  - `strategy_bets` no guarda la hora de la cuota (cambio de esquema);
  - el CLV de las señales no exige un cierre posterior, y eso ya pasaba antes.

## La app sin ventana abierta: `npm run servicio` (2026-12-04)

- **Antes, para usar la app había que dejar abierta su ventana de la Terminal.** Ahora `npm run servicio`
  la instala como servicio de macOS (launchd), y:
  - arranca sola al iniciar sesión y se vuelve a levantar si se cae;
  - sirve la API y la web construida en `http://localhost:7373`, la dirección de siempre;
  - solo escucha en este ordenador.
- **Las opciones** son `--estado`, `--reiniciar`, `--parar` y `--quitar`. Fuera de macOS no instala nada
  y lo dice.
- **`npm run go` sigue siendo el que actualiza.** Con el servicio puesto, en vez de abrir otra copia sobre
  la misma base:
  - reconstruye la web si cambió el código;
  - reinicia el servicio y abre el navegador.

  `npm run dev` también lo reconoce. `abrir.command` ya no dice «App cerrada» si la app sigue en marcha.
- **El guion que lanza launchd** busca Node aunque launchd no lea el `~/.zshrc`. También pone `npm` en el
  PATH, porque el servidor lo lanza para bajar resultados, y vacía su log a partir de 20 MB.
- **Sin secretos:** ni el plist ni el guion llevan ninguno; el servidor lee el `.env` él mismo.
- **Probado aquí, que no es un Mac:**
  - el guion, en un entorno vacío como el de launchd: encuentra Node y npm, y el servidor sirve la web y
    la API en 127.0.0.1:7373;
  - el plist, que se lee bien.

  launchd en sí queda para el Mac del propietario. Tests en `server/src/scripts/servicio.test.ts`.
- **Revisión de security-reviewer:** sin inyección por rutas en el plist ni en el guion (probado con
  nueve rutas hostiles) y sin secretos en lo que se escribe. Arreglado lo que encontró:
  - **Medio:** con `DEV_LAN=on` en el `.env`, el servicio escuchaba en toda la red sin contraseña. El
    guion fija `HOST=127.0.0.1`.
  - **Medio:** el log solo se recortaba al arrancar, y cada petición se apuntaba. Ahora el servicio
    registra solo avisos y errores (`LOG_LEVEL=warn`), y `--estado` lee solo el final del log.
  - **Medio, solo en un Mac:** se miraba si el puerto estaba libre antes de preguntar a la app. En un
    Mac, 127.0.0.1:7373 se puede ocupar aunque otra copia escuche en 0.0.0.0:7373, y salían dos
    servidores sobre la misma base. `npm run dev` y `npm run servicio` preguntan ahora siempre a la app.
  - **Bajo:** con la app abierta en una ventana, reiniciar el servicio lo dejaba relanzándose cada 30 s.
    `npm run go` y `npm run servicio` lo reconocen por el puerto de la API, que el servicio no usa, y
    se niegan.
  - **Bajo:** no se instala con `sudo`, y el guion queda solo para ti (0700).
  - **Sin arreglar en esta pasada:** el servidor escribía en la base antes de escuchar, así que, si
    launchd lo relanzaba con el puerto ocupado, escribía en cada intento. Lo resuelve el candado de abajo.
- **Revisión de data-guardian:**
  - **Alto, arreglado:** seguían pudiendo abrir la misma base dos servidores. Todas las defensas eran
    sondas a un puerto, y el servidor abre, migra y escribe la base antes de escuchar. Ahora toma un
    candado de la carpeta de datos (`db/candado.ts`, `data/.servidor.lock`) antes de abrir nada. Si lo
    tiene otro, sale con código 3 sin tocar la base, y launchd lo reintenta sin daño. `restaurarCopia`
    toma el mismo candado durante toda la restauración. Tests en `db/candado.test.ts` y
    `servidor.candado.test.ts`.
  - **Alto, arreglado:** `npm run auto` con el servicio caía cada día a reconstruir el tenis bajo el
    servidor en marcha. No conviven: cada uno se niega si el otro está puesto.
  - **Medio, arreglado:**
    - «auto ya no hace falta» era falso para el tenis; la documentación dice cómo traer su base;
    - `--parar` y los reinicios esperan a que el proceso haya salido;
    - `npm run go` reinicia si cambió el `.env`, y `npm run clave` lo dice;
    - una construcción fallida de la web devuelve la anterior;
    - el servicio de otra carpeta no se toca.
  - **Medio, sin arreglar** (anotado en el plan):
    - el servicio corre desde la copia de trabajo: el minuto entre `git pull` y el reinicio, y lo que
      se esté editando, lo ejecutan los procesos hijo de cada 6 h;
    - `versionsFor` guarda las versiones mientras dura el proceso, aunque `postprocess.json` cambie.
  - **Bajo, sin arreglar:** la retención de copias (14 copias ahora son 14 días), el WAL que no se
    recorta y `marcarMuertas` solo al arrancar.
- **Segunda revisión de data-guardian, sobre el candado: bien para guardar.**
  - **Arreglados los cuatro bajos:**
    - una espera no numérica colgaba el servidor para siempre;
    - los tests nuevos dejaban carpetas temporales;
    - el test del segundo servidor no bloqueaba la red del hijo;
    - el candado dejaba un `-journal` (ahora el diario va en memoria). Queda anotado el cuidado con los
      cerrojos POSIX.
  - **Medio, de antes y anotado en el plan:** `npm run auto` con la app abierta en una ventana (no como
    servicio) sigue pudiendo reconstruir el tenis bajo un servidor en marcha. El arreglo barato es que
    `update-data`, `update-all` y `fetch-data --force` tomen el mismo candado.

## Destacados: cada deporte que no sale dice por qué (2026-12-04)

- **El propietario solo veía NHL y NFL en Destacados.** Reproducido sobre una copia de la release, sin
  clave:
  - la NHL y la NFL tienen calendario propio y gratuito, así que sus partidos son reales sin cuotas;
  - el fútbol, el baloncesto, el béisbol y el tenis solo tienen partidos reales cuando llegan por las
    cuotas; si no, son de demostración, y esos no entran nunca (su probabilidad no es de un partido real);
  - la UFC no tenía combates en la ventana.

  La página solo daba un total («N de demostración no se incluyen») y no decía qué deporte faltaba ni por qué.
- **Ahora `/api/top-picks` trae `porDeporte`.** Para los siete deportes, cuántos entran, cuántos se quedan
  fuera y la causa que dejó la última ingesta de sus cuotas (`readOddsReason`, solo lectura).
- **La página tiene una caja, «Deportes que no salen aquí».** Para cada deporte sin partidos dice por qué:
  - solo partidos de demostración, con la causa de las cuotas (sin clave, freno del plan, el proveedor no
    contesta, no ofrece la competición, sin precios);
  - partidos aún sin predicción;
  - estimaciones ilegibles;
  - ningún partido en la ventana;
  - sin datos de ese deporte.
- No cambia qué partidos entran ni su orden, cifras o confianza. Los totales de siempre siguen y son la
  suma de los deportes. Con un servidor de antes, la caja no sale.
- Tests en `picks/ausentes.test.ts` y `revision-pr17.spec.ts`.
- **Revisión de quant-reviewer:** la lista sale idéntica con el `top.ts` de antes y el de ahora (24, 48 y
  168 h), los totales cuadran y la lectura no escribe nada. Arreglado lo que encontró, con su test:
  - **Medio:** de un deporte cuyos partidos llegan con las cuotas (la UFC siempre, y los demás sin
    demostración), sin filas, la caja decía «ningún partido en las próximas 48 h», y eso no se sabe. Ahora
    `porDeporte` dice qué deportes tienen calendario propio (`calendario`: NFL y NHL). De los demás, si sus
    cuotas fallaron, la caja dice «Sus partidos llegan con las cuotas: sin ellas, no se sabe si juega», y por qué.
  - **Bajo:** un fallo en una sola fila marcaba el deporte entero como «sin datos» y se llevaba el partido.
    Ahora «sin datos» es solo que no se pudo leer su tabla. Unas razones ilegibles dejan el partido, con
    su confianza y sin motivo.
  - **De antes, anotado:** si dos predicciones registradas apuntan al mismo partido, sale dos veces. No se
    ha visto en datos reales.
- **«Mi selección» en inglés (lo vio ui-tester).** La nota de la combinada era la frase del servidor en
  español. Viaja también como código (`picks.combinada.etiqueta`). El esquema de la respuesta la declara;
  sin eso, Fastify la quitaba.

## Lo que encontró ui-tester en las propuestas del 30-nov (2026-12-01)

- **Mis apuestas: el botón ya no se queda en «Guardando…».** Con una hora del partido que no existe en tu
  zona (el salto de primavera), el aviso salía pero el botón seguía desactivado, también después de
  corregir la hora. La salida temprana de `BetForm.tsx` no devolvía el estado. Test en
  `revision-pr17.spec.ts`.
- **El banco de papel dice en inglés por qué no apuesta.** El motivo era una frase del servidor en español
  (`paper/bankroll.ts`). Viaja ahora también con código: `papel.motivo.sinCuotasReales`, `ningunoPaso`
  (con su plural: «Se evaluó 1 partido…», ya no «partido(s)») y `errorCandidatas`. El motivo no se guarda
  en ninguna parte. Los rechazos de la última pasada, que sí se guardan, siguen en español: son la
  tercera parte de la propuesta 3. Tests en `paper/motivo.test.ts` y `revision-pr17.spec.ts`.
  - Revisado por quant-reviewer: sin defectos. Con los mismos datos, el árbol de antes y el de ahora
    apuestan lo mismo y guardan las mismas señales, alertas y última pasada.
  - `paper/bankroll.ts` está en la huella de la estrategia, así que cambia `strategy_version`. Este PR ya
    lo cambiaba (fase B), y se despliega todo junto: no añade una frontera nueva.
- **Sin tocar:** tres tablas de 22rem son más anchas que la pantalla a 320 px. Se desplazan dentro de su
  contenedor, con su indicación, y la página no se desborda.

## Propuesta 3: lo que encontró quant-reviewer (2026-11-30)

- **Sin bloqueantes, y nada cambia una decisión.** En 80.000 casos al azar (con la política de siempre y
  con una rara) salen las mismas decisiones, selecciones, importes, razones, familias y niveles de
  confianza con el árbol de antes y con el de ahora. Lo guardado al registrar una evaluación es igual. El
  test de mutantes pasa de 36 a 38, y siguen todos los que quitan una regla o un recorte.
- **Medio, arreglado con su test:** la columna `ood` de `prediction_assessments` (inmutable) empezaba a
  guardar los códigos. Vuelve a guardar lo de siempre, grave y texto. Guardar códigos es la tercera parte,
  con su revisión.
- **Bajo, arreglado con su test:** un factor diminuto se escribía «0,0 pts» aunque se simula. Conserva sus
  cifras («+0,04 pts»).
- **Info, arreglado:** un nivel que no estuviera en el catálogo ya no deja el partido sin evaluación.
- **Info, sin tocar:** un nombre con «{n}» dentro se rellenaría como parámetro. Ningún nombre real lleva
  llaves, y la web hace lo mismo.

## Propuesta 3 del 30-nov, segunda parte (2): el panel de confianza entero, en tu idioma (2026-11-30)

- **18 códigos más:**
  - los motivos y la etiqueta del mercado;
  - los escenarios y los supuestos de la sensibilidad;
  - los criterios de estabilidad y desacuerdo;
  - lo que significa la incertidumbre;
  - la deriva y la nota;
  - el régimen de la UFC.

  La web escribe el empate («Empate», el nombre del resultado en el motor) en tu idioma.
- **Arreglado, con su test antes:** los supuestos escribían los puntos con todos los decimales del cálculo
  («Alcance: −24,598439455000182 pts»). Ahora llevan uno: «−24,6 pts», y también «+8,0 pts» donde antes
  decía «+8». No se guardan.
- **El español cambia en una frase más:** «solo 1 casa cotiza» / «solo 3 casas cotizan» en vez de
  «casa(s) cotizan». Esta sí puede ir dentro de una razón guardada («mercado de calidad baja (proxy): …»):
  las filas nuevas la dirán así, y la familia («mercado de calidad baja») se reconoce igual.
- **El test de las fichas ya no excluye el panel «¿Me puedo fiar?».** Las siete fichas llevan su
  evaluación de confianza calculada con el motor de ahora sobre la base de pruebas, abren lo plegado y, en
  inglés, no queda nada en español.
- Lo que falta de la propuesta 3, para otra tanda:
  - guardar los códigos con cada evaluación nueva (columna nueva, data-guardian);
  - reconocer las familias por código (quant-reviewer);
  - las alertas, el archivo y el banco de papel, que leen la frase guardada.

## Propuesta 3 del 30-nov, segunda parte (1): datos, fuera de distribución, componentes y régimen (2026-11-30)

- **115 códigos más** en el panel «¿Me puedo fiar?»:
  - los datos que entran en la calidad de datos, en los siete deportes, y la frase de la puntuación;
  - lo que está fuera de distribución;
  - los nombres de los componentes del modelo;
  - el régimen y su nota.
- La plantilla española de cada frase **se sacó del literal de antes** (cada `${…}` pasa a su parámetro),
  así que no puede cambiar por una errata. El arnés da las mismas frases; solo cambian los parámetros de
  las razones, que ahora llevan esos trozos con su código: «fuera de distribución: …», «componentes en
  contra: …» y los avisos de «lo que haría falta».
- **El español cambia en dos frases, que no se guardan:** «1 retirada reciente» y «1 dato marcado
  DESCONOCIDO no cuenta», en vez de «retirada(s)» y «dato(s)» (la regla D14 del catálogo).
- Queda para la siguiente: el mercado, los escenarios de la sensibilidad, los criterios de estabilidad y
  desacuerdo, y la deriva.

## Propuesta 3 del 30-nov, primera parte: las razones del motor de confianza, en tu idioma (2026-11-30)

- **Antes.** El panel «¿Me puedo fiar?» de cada tarjeta escribía en español también en inglés: por qué
  apostar o no, lo que haría falta, los recortes del importe, las señales de la confianza y su criterio.
- **Ahora** cada una de esas frases sale del catálogo de explicaciones con su código (58 códigos nuevos),
  y la web las escribe en tu idioma. Una pieza sin código sale con la frase del servidor.
- **La frase en español es la misma, byte a byte:** es la que se guarda en `prediction_assessments`
  (inmutable) y por la que se reconocen las familias de motivo. Con los dos árboles, las 161 decisiones
  del arnés dan las mismas decisiones, importes y frases; solo se añaden los códigos.
- **Lo que queda para la segunda parte**, con su frase en español dentro de la traducida:
  - el texto de fuera de distribución;
  - los nombres de los componentes;
  - los avisos de calidad de datos y del mercado;
  - el régimen, la deriva y los escenarios de la sensibilidad.

  Por eso el test de las fichas aún deja fuera el panel.
- Tests:
  - `web/src/i18n/confianza.test.ts`: 20 salidas reales del motor; en español, la frase guardada; en
    inglés, sin español fuera de esos trozos;
  - el catálogo comprueba los 58 códigos en los dos idiomas;
  - `trust/mutantes.test.ts` reconoce las ayudas nuevas (`razon(…)`, `recorte(…)`), y cada mutante de
    `decidir` sigue cayendo.

## Propuesta 7 del 30-nov, segunda parte: la hora del partido en las apuestas (migración v33) (2026-11-30)

- **Antes.** Una apuesta personal sin enlace a una instantánea no sabía el día de su partido, y lo
  pendiente contaba en el tope de pérdida de cada día (estricto, y correcto).
- **Ahora** cada apuesta puede llevar la hora de su partido (`bets.commence_time`, migración v33,
  aditiva; las de antes quedan sin hora, sin suponerles ninguna):
  - el formulario la pide opcional, en la zona elegida, y la rellena sola desde la ficha del partido o al
    elegir uno de la lista;
  - la lista de Mis apuestas la enseña;
  - el CSV la exporta y la importa; la vista previa de la importación la enseña.
- **Exposición por día:** lo pendiente con hora cuenta en el día de su partido. La hora apuntada en la
  apuesta manda sobre la de la instantánea enlazada (un aplazamiento se corrige en la apuesta). Sin hora
  ni enlace, «día desconocido», como antes.
- **Solo un instante con zona.** Una hora sin zona no se adivina, y una fecha que no existe (30 de
  febrero) se rechaza en vez de correrse al 2 de marzo.
- **Revisado por data-guardian:**
  - la migración es aditiva e idempotente en las dos disposiciones (una base y libro mayor aparte);
  - restaurar una copia anterior y volver atrás de versión funcionan;
  - el CSV va y vuelve igual.

  Arreglado lo que encontró, con su test:
  - medio: las fechas imposibles se corrían de día. Lo arrastraba también el `settled_at` del CSV, desde
    antes; arreglado igual;
  - bajo: al editar, la hora se reenviaba rehecha desde el minuto local (perdía segundos y, en el cambio
    de hora de otoño, podía caer en la otra 02:30). Ahora solo viaja si cambia;
  - bajo: test de la migración sobre un libro mayor en v32 (`db/v33.test.ts`);
  - bajo: la instantánea mandaba sobre una hora corregida;
  - la vista previa del CSV la enseña.
- Tests: `bets/horaPartido.test.ts`, `db/v33.test.ts`, `web/src/lib/horaLocal.test.ts` (horario de
  verano, la hora que no existe) y uno de navegador.

## Propuesta 7: lo que encontró quant-reviewer en el panel del favorito y en la huella (2026-11-30)

- **Medio:** con su propia familia de dos pruebas, el panel del favorito subía la probabilidad de que la
  página dijera «descalibrado» por puro azar: del 3,7 % al 7,6 % en el fútbol. En los binarios, además,
  su Spiegelhalter es el mismo número que el del local. Ahora **solo describe**: cubetas con su intervalo,
  lo dicho y lo pasado, sin pruebas ni veredicto. La definición (`calibracion-partido-v1`) y los umbrales
  de los paneles de siempre no cambian.
- **Bajo:** el texto prometía más de lo que mide. Ahora dice «sirve para mirar si…», «si pasó» (el
  favorito puede ser el empate) y que es la estimación congelada más alta, no el favorito de la casa ni
  siempre la cifra de la tarjeta.
- **Bajo, en el test de la huella:**
  - la infraestructura (base de datos, esquemas, ingestas) solo se acepta si llega por `db.ts`;
  - se leen los imports con comillas simples y dobles;
  - un import dinámico relativo hace fallar el test;
  - la regla de `explicar.ts` vale para todos los ficheros de la huella.
- Comprobado por quant-reviewer: elegir el favorito por la probabilidad más alta no sesga nada (en
  20.000 simulaciones bien calibradas, el panel rechaza el 3,7 % y el 4,7 %), y la lista de excepciones
  de la huella no deja fuera nada que mueva una cifra.
- Anotado, sin tocar: la NFL corta la ventaja con `>` y el resto con `≥`; es de antes.

## Propuesta 7 del 30-nov: el panel del favorito y tres decisiones de las tarjetas (2026-11-30)

- **El panel del favorito** (Confianza, «Calibración por partido»): cada partido una vez, la
  probabilidad que se le dio al favorito y si ganó. Responde a «cuando dice 70 %, ¿gana el 70 %?».
  - Un empate exacto en lo más alto no tiene favorito: queda fuera y se cuenta.
  - Es su propia familia de dos pruebas (z de Bonferroni del binario, 2,24); los paneles por resultado
    y sus umbrales no cambian.
  - Mismas reglas que el resto de la calibración: la estimación congelada, registrada y legado aparte,
    nada con menos de 30 y nunca «calibrado».
  - Tests: `evaluation/calibracion.favorito.test.ts` y la prueba de navegador de la fase E.
- **Tres decisiones de diseño que estaban abiertas** (plan, «D, por diseño»):
  - **Destacados:** sin cuota real, la línea ya dice «sin cuota real · justa …», y ahora lleva la nota
    de «Sin mercado» al pasar por encima. La insignia aparte ya no lo repite. Con cuota real y sin
    mercado guardado, la insignia sigue: dicen cosas distintas.
  - **La frase del método en cada tarjeta de la NHL** se queda corta («Prórroga y tanda incluidas»),
    y entera al pasar por encima. La cabecera de la página y el titular de la tarjeta ya la dicen.
  - **Qué resultado se espera en cada fila de Partidos:** a la vista sigue igual (el favorito en negrita
    y con la cifra más grande). Pero el enlace de la fila tiene nombre propio y tapaba las cifras para un
    lector de pantalla, que oía «Abrir A – B» y nada más. Ahora oye «Abrir A – B. Lo más probable: gana
    A, 62,0 %», o «Igualado» si las dos cifras más altas se escriben igual.
  - Tests de navegador en `revision-pr17.spec.ts`; los dos fallaban antes.

## Propuesta 4 del 30-nov: las frases de la tarjeta, fuera de la huella del modelo (2026-11-30)

- **Antes.** `model_version` es la huella del contenido de los ficheros del modelo, y el resumen de
  cada tarjeta (el titular y las viñetas) se armaba dentro de `predict.ts`. Cambiar qué se cuenta o
  con qué cifras abría una versión nueva del modelo sin que cambiara ningún número: una instantánea
  más por partido próximo y otro grupo en la evaluación por versión. (El texto ya vivía en
  `explicaciones/catalogo.ts`, fuera de la huella, desde la fase C.)
- **Ahora** el resumen de cada deporte vive en `<deporte>/explicar.ts` (`model/explicar.ts` en el
  tenis), fuera de `MODEL_FILES`, junto a dos ayudas que solo escriben (`describeStarter` del béisbol;
  `humanGap` y el descanso del baloncesto).
- **Sigue en la huella** lo que decide algo: las probabilidades, la fiabilidad con sus motivos, los
  factores y su lectura, y el veredicto.
- **Mismo resultado.** Con los dos árboles, 2.000 predicciones de los siete deportes, 756 casos de
  fiabilidad del tenis y 161 decisiones de confianza salen iguales byte a byte.
- **Efecto al desplegar.** Esta vez `model_version` cambia en los siete deportes porque se mueve
  código; este PR ya lo cambiaba, así que sigue siendo un solo cambio. Desde aquí, una frase nueva no
  abre versión.
- Test: `versions.test.ts` comprueba que ningún `explicar.ts` ni el catálogo entran en la huella, y
  que cada fichero de la huella existe.
- Queda como texto de la API, sin que la web lo enseñe: `reliability.label` («fiabilidad alta»), la
  nota del tenis sobre los sets y la nota de post-proceso de la NHL y la UFC.
- **Revisado por quant-reviewer**, sin bloqueantes: nada de lo movido cambia una probabilidad, un nivel
  o banda de fiabilidad, un factor, una decisión de confianza ni una fila guardada. Lo que encontró, cada
  cosa con un test que antes fallaba:
  - **Medio, de antes:** la huella dejaba fuera código que mueve la cifra publicada: la calibración y la
    mezcla (`postprocess/blend.ts`, `platt.ts`, `isotonic.ts`, `params.ts`), el de-vig y la comparación
    con el mercado, los repos de cada deporte, y en el fútbol las bajas, las alineaciones, las mitades,
    los conteos, las props y la elección del Dixon-Coles. En la UFC, el corte del holdout con el que se
    ajustan los pesos. Lo reprodujo: con la mitad de peso en la mezcla, la NFL publicaba 55,3 % en vez
    de 55,7 % con la misma `model_version`.
    - Ahora están en `MODEL_FILES`.
    - `versions.test.ts` recorre los imports de cada `predict.ts` y falla si algo que corre al predecir
      no está en la huella ni en una lista de excepciones con su porqué: la base de datos, los esquemas,
      el catálogo de frases, el resumen y los informes.
  - **Bajo:** `humanGap` del baloncesto y `describeStarter` del béisbol habían salido de la huella, y
    también escriben los motivos de la fiabilidad y la etiqueta del abridor. Vuelven a `predict.ts`, y el
    test vigila que `predict.ts` solo tome de `explicar.ts` el resumen.
  - **Info:** la frase del mercado del tenis y del baloncesto recalculaba el veredicto con otra resta. En
    el umbral exacto de 5 pp podía decir «coincide» con ventaja a la vista. Ahora lee el veredicto
    (`model/explicar.test.ts`).
  - **Info:** el comentario de `football/lineups.ts` decía que el calendario ensancha la banda de
    fiabilidad, y no lo hace. Arreglado el comentario.
  - Las 2.000 predicciones siguen iguales byte a byte.

## Propuesta 6 del 30-nov: la ficha de los siete deportes, probada en el navegador (2026-11-30)

- **Antes.** El servidor de los e2e arranca sin datos, así que la tarjeta completa de cada deporte solo
  se había visto con datos a mano.
- **Ahora** `web/e2e/fichas.spec.ts` abre la ficha de los siete deportes, en español e inglés, a 1280
  y 320 px (28 casos). Cada ficha se sirve desde `web/e2e/fixtures/<deporte>-ficha.json`, con la forma
  de una respuesta real de su API y todos los nombres, estadios, ciudades e ids sustituidos por
  sintéticos. Comprueba que:
  - la tarjeta se pinta, sin `undefined` ni `NaN` ni claves del catálogo a la vista;
  - en inglés no queda español dentro de la tarjeta;
  - la página no se desborda a lo ancho;
  - no hay errores de JavaScript.
- **Lo que encontró.** A 320 px la ficha del béisbol desbordaba la página 25 px en español y 5 en
  inglés: la fila de insignias de la tarjeta («abridores estimados», «bullpen cargado», «partido demo»)
  no se partía ni se encogía. Las tarjetas de fútbol, baloncesto, béisbol, NFL y NHL tenían la misma
  fila; en las cinco ahora se parte en líneas y se alinea a la derecha. El test fallaba antes del arreglo.
- **Segunda pasada: lo plegado.** El test abre ahora lo plegado de la tarjeta («¿Por qué?», el detalle)
  y busca más palabras del español. Encontró, cada cosa con el test fallando antes del arreglo:
  - **Español en la web en inglés**, cuatro frases que escribía el servidor:
    - la nota del post-proceso del fútbol y la NFL («sin precio para este partido», «sin cuotas
      históricas suficientes…»). Lleva ahora un código (`postprocess.applied.nota`). La nota medida
      tiene cifras dentro del texto; el código dice lo mismo sin ellas, y la API sigue dando la nota
      con sus cifras en `note`. En español la ficha dice ahora «sin cuotas históricas suficientes para
      ajustar el peso de la mezcla, así que queda apagada».
    - El aviso de calendario del fútbol («2 partidos en 10 días y solo 1 de descanso…»): con código
      (`rotation.explicacion`), la misma frase en español.
    - Los nombres de los mercados poco líquidos del fútbol: la web los escribe por su clave.
    - «empate» en el reparto del margen de la NFL.
  - **Un desborde a 320 px en inglés**: la tabla de señales del detalle del baloncesto y del tenis no
    dejaba encoger la columna de la etiqueta. Ahora se parte.
  - Queda fuera el panel «¿Me puedo fiar?»: su texto es del motor de confianza (propuesta 3). El test lo
    excluye por ahora (`data-panel="confianza"`).
  - Test del servidor: `football/notasCodigo.test.ts`. Las probabilidades no cambian: 2.000 predicciones
    de los siete deportes dan las mismas cifras y frases, y solo añaden `nota`.
  - `postprocess/apply.ts` está en la huella del fútbol y la NFL. Su `model_version` ya cambiaba con
    este PR, así que al desplegar sigue siendo un solo cambio.

## Propuesta 5 del 30-nov: «¿Acertó?» y «Hoy» ya no escriben al leer (2026-11-30)

- **Antes.** Cada petición de «¿Acertó?» y «Hoy» rellenaba `shown_*` de las filas antiguas del fútbol y
  la NFL con un UPDATE.
- **Ahora** lo hacen el arranque, una vez antes de escuchar y con el recuento o el error en el
  registro, y el ciclo de resultados, que ya lo hacía.
- Las filas nuevas se registran ya con `shown_*`.
- Test: `today.sinEscribir.test.ts`. Con el `today.ts` de antes falla.
- **Revisado por data-guardian:**
  - los disparadores permiten escribir `shown_*` una vez y nada más, como antes;
  - el arranque corre después de las migraciones y antes del planificador;
  - 3.000 + 3.000 filas, en 885 ms.

  Arreglado lo que pidió: el error ya no se traga en silencio, y el comentario dice qué lecturas dejan
  de escribir (otras rutas, como el historial de la NFL, siguen haciéndolo a su manera).

## Propuestas del 30-nov, 1 y 2: el estado de los datos y el holdout en la reconstrucción (2026-11-30)

- **1. ¿Están al día los datos?** Comprobado sobre la última release publicada (bajada a una carpeta
  temporal, sin `--force`); el servidor real no está al alcance de esta sesión.
  - Al día: fútbol, baloncesto, NFL y NHL hasta el 29-30 de noviembre, y la UFC hasta el 21.
  - El béisbol acaba el 28 de septiembre, con la temporada.
  - El tenis ATP se queda en el 17 de enero de 2026: las dos fuentes de GitHub dejaron de
    actualizarse (ver `docs/FUENTES.md`), y la de reserva, tennis-data.co.uk, no se alcanza desde aquí.
    La página del tenis ya avisa de que su historia está atrasada.
  - Los otros avisos de `doctor` eran de una copia vieja; con la release de hoy no salen.

  No cambia código.
- **2. La reconstrucción ya no puntúa el holdout final.**
  - Antes, «¿Acertó?» rellenaba los huecos del registro en vivo con el modelo de hoy reproducido
    sobre partidos pasados, también de temporadas reservadas (fútbol desde 2026, NFL desde 2024, NHL
    desde la 2025-26, UFC desde 2026), y con ellos hacía porcentajes por deporte y por día.
  - Ahora esos partidos no se reconstruyen: se cuentan como «reservados» y la página lo dice.
  - Lo registrado en vivo sí se sigue puntuando: se predijo antes del partido.
  - La NHL y la UFC usan además su `puntuable` (calentamiento y holdout), como sus backtests; antes lo
    ignoraban.
  - Efecto visible: en esos cuatro deportes, «¿Acertó?» enseña solo lo registrado en vivo de la
    temporada en curso.
  - Tests: `recent/reserva.test.ts`. Además:
    - las comprobaciones de equivalencia con el backtest (`evaluation/replay.test.ts`) pasan a
      temporadas abiertas;
    - las de la NHL y la UFC dicen la regla nueva.
  - **Revisado por quant-reviewer.** La regla está bien leída, y ninguna otra ruta puntúa el modelo
    de hoy sobre el holdout. Arreglado, con su test:
    - el cierre del fútbol y la NFL no tenía test;
    - el pie contaba como «dejados fuera» partidos ya puntuados en vivo (y como «sin historia», desde
      antes) y partidos posteriores a la ventana;
    - la UFC usaba pesos ajustados con todas las peleas anteriores al holdout. Con el holdout cerrado,
      toda pelea reconstruida estaba dentro de ese ajuste. Ahora usa el walk-forward del backtest,
      igual cifra a cifra.

## Seguimiento del PR #18: lo diferido (2026-11-25)

Cada arreglo, con un test que antes fallaba. El detalle, en «Decisiones», diferidos, del plan.

- **La cifra de un partido, dicha** (decisión del propietario).
  - Partidos enseña la última instantánea y la ficha la publicación, como antes.
  - Ahora la ficha dice las dos siempre que se escriban distinto, y la fila dice «Última estimación»
    o «Publicada». Antes, desde 0,5 pp, y con una nota que hablaba de otra cifra.
- **Los tests ya no escriben el registro de experimentos real**, ni la referencia del walk-forward:
  rutas opcionales con la versionada por defecto, y sin variable de entorno.
- **El visitante del fútbol, el guardado, en todas partes**, no 1 − local − empate:
  - «¿Acertó?», la lista y la ficha (`/api/resultado`);
  - Partidos sin instantánea;
  - Destacados.

  Una publicación que no suma 1 se excluye, como en la evaluación en vivo; en Destacados se cuenta
  aparte. Tres de estos sitios los encontró quant-reviewer al revisar la tanda.
- **Rendimiento en el tiempo: los pendientes por periodo.** Los partidos empezados y aún sin
  resultado; esos periodos salen «provisional» y huecos.
- **Números en inglés**: «56.8%», no «56.8 %», en once componentes, el historial de la ficha y 37
  frases del catálogo; lo que usó el modelo, sin separador de miles.
- **Lo que quedaba de D.**
  - Un esqueleto mientras se comprueba la sesión, en vez de una página en blanco.
  - El panel lateral ya no repite «Abrir partido».
  - Pasadas 12 h sin resultado, «el resultado aún no está descargado» en vez de «En juego».
- **No se cambia, con evidencia:**
  - la señal de que la fila de deportes se desliza ya existe (máscara de `desliza-x`);
  - «CON RESERVAS» es la forma corta de «Estimación con reservas».

## Seguimiento del PR #18, segunda tanda: revisiones finales (2026-11-25)

- **quant-reviewer sobre C (2) a C (5): solo cambió el texto.** Con los dos árboles, 1.351
  predicciones, 876 casos de fiabilidad y de bajas y 161 decisiones de confianza dan los mismos
  números, decisiones y razones. Dos cosas que se dicen aquí:
  - **`model_version` cambia en los siete deportes.** La huella es del contenido de sus ficheros
    (`versions.ts`), y los textos estaban en ellos. Al desplegar, cada partido próximo gana una
    instantánea más («nueva versión del modelo»), y la evaluación por versión empieza un grupo nuevo.
    Ningún número cambia. Los textos viven ahora en `explicaciones/catalogo.ts`, que no entra en la
    huella.
  - **El español cambia solo en los espacios.** Pasan a duros en «±25 %», alrededor de « – » en los
    marcadores y en «~5 %» y «~−3 %» de las bajas. Nada guarda ni analiza esas frases.
- **Pasada final de ui-tester** a 1280, 390 y 320 px, en claro y oscuro, en los dos idiomas. Arreglado,
  con su test:
  - en inglés, la diferencia modelo − mercado que redondea a cero decía «0,0 pp»; ahora «0.0 pp»
    (`diferenciaPp` en `lib/formato.ts`);
  - a 320 px, el nombre del grupo en Partidos se cortaba en «N…» junto al mercado; ahora el mercado baja
    de línea.
- **El gráfico de deriva de siempre** ya no dibuja los días cuya ventana no llega al mínimo con el que
  el servidor concluye algo (100 predicciones), y lo dice. Antes bastaba una. Lo había pedido
  quant-reviewer en la fase E.
- **Encontrado y no arreglado, anterior a este trabajo** (en «Diferido» del plan):
  - Partidos enseña la última instantánea y la ficha la primera publicación: por debajo de 0,5 pp de
    diferencia, dos cifras sin decirlo. Pide decidir cuál es «la» cifra.
  - Texto del servidor en español en Confianza.
  - Mezclas de formato de números en inglés en la ficha.

## Seguimiento del PR #18, fase D: jerarquía visual y móvil (2026-11-24)

Sale de una auditoría de ui-tester en el navegador, a 1280, 390 y 320 px (la tabla, con lo que se hizo
con cada hallazgo, en `docs/plans/seguimiento-pr18-2026-11.md`). Cada arreglo tiene antes un test de
Playwright que fallaba.

- **Partidos, la fila.**
  - Los nombres se parten en líneas en vez de cortarse. A 320 px, 103 de 134 se cortaban
    («Edmonton Oi…») y solo se leían con el ratón encima.
  - La probabilidad del favorito es la cifra más visible de la fila: 18 px, frente a los 15 de los
    nombres.
  - La fila no se estira a todo el ancho: a 1280 px la probabilidad quedaba a unos 700 px del nombre.
  - Una marca «›» dice que la fila se abre. Antes no había nada visible.
- **«Lo que el modelo ve más probable»**, en la página de cada deporte y en el móvil:
  - empieza cerrado: abierto medía unos 1.830 px y el primer partido quedaba a más de 2.200 px;
  - sin precio de mercado en ninguna fila, no enseña las columnas «Mercado» y «Dif.», que solo
    repetían «—»; sin cuota en ninguna, tampoco «Pago si gana».
- **Zonas de toque de 24 px como mínimo** en «Abrir partido», «Ver contra qué se ha medido»,
  «Cambiar» (la zona), «Mis estimaciones guardadas», «Quitar filtros», el estado y «Por qué esa
  confianza». Medían de 17 a 20 px de alto.
- **NHL y UFC, con un error del servidor**, ya no enseñan debajo «No hay partidos próximos», que lo
  contradecía.
- Dos tests del móvil (K4 y K12) abren antes el panel, que ahora empieza cerrado: es un cambio a
  propósito.
- Sin hacer, en «Diferido» del plan:
  - las insignias casi repetidas de las tarjetas;
  - la página en blanco mientras carga;
  - la señal de que la fila de deportes se desliza a 320 px;
  - los enlaces repetidos del panel lateral;
  - decir en la fila qué resultado se espera, no solo su probabilidad.

## Seguimiento del PR #18, fase E: calibración por partido y rendimiento en el tiempo (2026-11-24)

- **El defecto.** El diagrama de fiabilidad contaba cada SALIDA como una observación: tres por partido
  en el fútbol y dos, espejadas, en los binarios.
  - 50 partidos al 50 % que ganó siempre el local salían «perfectos», y un sesgo hacia el local no se
    veía.
  - Mezclaba registrada y legado.
  - No tenía intervalos ni un mínimo de muestra.
- **Calibración por partido** (`calibracion-partido-v1`, `GET /api/evaluation/calibracion`):
  - un partido por panel; en el fútbol, local, empate y visitante;
  - intervalo de Wilson, y nada dibujado con menos de 30;
  - registrada y legado aparte, y lo reconstruido fuera;
  - veredicto con calibración en grande y Spiegelhalter, corregido por pruebas múltiples, que nunca
    dice «calibrado».
- **Rendimiento en el tiempo** (`rendimiento-periodo-v1`, `GET /api/evaluation/rendimiento`):
  - Brier por mes o por semana en la zona de la política, por cohorte y versión;
  - n e intervalo en cada punto, sin línea que los una;
  - las exclusiones por motivo y la comparación con el mercado en los mismos partidos;
  - un desglose por periodo y una exportación nueva (`evaluadas`) que salen de la misma función.
- **Lo de siempre se calcula como antes.** El diagrama de siempre, su ECE y `/api/monitoring` no
  cambian de método; solo sus rótulos: «por salida» y «deriva del modelo (cifra cruda al publicar)».
  - Una excepción, el arreglo del fútbol del final de esta entrada, que también les llega: una
    publicación cuya suma se aparta de 1 en más de 0,001 deja de contarse.
  - Las bien formadas dan lo mismo.
  - La deriva que recorta importes (`trust/drift.ts`) lee las publicaciones tal cual y no cambia.
- **Definiciones de quant-reviewer**, fijadas antes del código. 17 tests de sus casos: bordes de
  cubeta, el 50 %, empates, cambio de versión, cambio de hora, solo legado, Wilson, veredictos,
  periodos vacíos, zona inválida y el mercado. También un test de rutas y Playwright con datos
  sintéticos.
- Interruptores nuevos: `analitica.calibracion` y `analitica.rendimiento`.
- **Revisión de quant-reviewer sobre la implementación**, arreglada con sus tests:
  - el desglose pide la cohorte y la versión de su punto;
  - el conjunto de un panel no da cifra con menos de 30 partidos, ni pruebas con menos de 100;
  - las exclusiones van con su cohorte y se enseñan una vez;
  - un periodo cortado por el filtro lo dice;
  - la exportación avisa con una zona inválida y trae los excluidos;
  - un formateador de fechas por zona, no por fila;
  - en el fútbol, una publicación que no suma 1 ya no se renormaliza antes de la política: se excluye,
    como en la exportación de predicciones.

## Seguimiento del PR #18, fase C (5): la ficha común, en tu idioma (2026-11-24)

- **Lo que usó el modelo.** Las entradas de cada instantánea se escriben por su clave y los nombres
  del partido (`explicaciones/entradas.ts`), también en las instantáneas guardadas antes:
  - no se lee la etiqueta guardada en español;
  - el código solo se adjunta si dice exactamente lo que se guardó; si no, se enseña lo guardado.
- **El «¿Y si…?» y «Qué mueve la probabilidad».**
  - Cada factor lleva el código de su etiqueta, que es la de la predicción, y el del porqué de su
    rango.
  - La NHL y la UFC ganan códigos para sus etiquetas de factores.
  - La nota de la simulación y la del método de Shapley salen del catálogo.
- **El aviso de cada deporte** sale del catálogo: el `DISCLAIMER` del servidor es la misma frase, y
  la web lo escribe en tu idioma. Las siete frases en español son idénticas a las de antes.
- **Sigue en español: lo que escribe el motor de confianza.**
  - Qué es:
    - las razones de apostar o no y lo que haría falta;
    - las señales de confianza;
    - la calidad de datos;
    - los escenarios de estabilidad;
    - lo fuera de distribución;
    - el régimen y los hitos.
  - Por qué queda fuera:
    - sus razones se guardan como texto en `prediction_assessments.reasons`, una tabla inmutable del
      libro mayor;
    - las familias de razones se reconocen con expresiones sobre ese texto (`trust/decision.ts`).

    Darles código pide una columna nueva (migración), reglas de familia por código con las antiguas
    para las filas de antes, y la revisión de data-guardian y quant-reviewer. Queda anotado en el plan.
- **Ningún número ni rango cambia.**

## Seguimiento del PR #18, fase C (4): baloncesto y béisbol, en tu idioma (2026-11-24)

- **El baloncesto y el béisbol escriben sus explicaciones con código** (84 códigos):
  - el titular y las viñetas;
  - los motivos y el aviso de fiabilidad;
  - la lectura de la ficha y sus factores;
  - el veredicto del béisbol («Gana …»);
  - el hándicap del baloncesto («sin favorito claro (pick'em)»);
  - la descripción del abridor del béisbol, que la tarjeta enseña al pasar por encima.
- **Fechas.** Nuevo parámetro `fecha`, escrito con el formato de cada idioma y sin depender de la zona
  del navegador. Lo usa «Los datos llegan hasta 03/10/2025».
- **Formato y frases.**
  - La diferencia de Elo del béisbol, el hándicap de la línea de carreras («−1,5») y la diferencia
    media del historial del baloncesto salen con la coma o el punto de cada idioma.
  - En béisbol, «Partido muy igualado: Gana X es solo ligeramente favorito» pasa a «X es solo
    ligeramente favorito».
  - Plurales arreglados.
- **Un abridor sin nombre en la base** se nombra por el identificador que trae el dato, nunca por un
  nombre inventado (antes salía «null»).
- **No cambia ningún número.**
- **Con esto, los siete deportes escriben en tu idioma** la tarjeta y la lectura y los factores de la
  ficha. Siguen en español las piezas comunes de la ficha: entradas, «¿Y si…?», panel de confianza y
  aviso.
- **Fechas mal escritas en el registro.** La entrada del fútbol y una nota del plan decían 25-nov; eran
  del 24.

## Seguimiento del PR #18, fase C (3): el fútbol, en tu idioma (2026-11-24)

- **El fútbol escribe sus explicaciones con código** (46 códigos):
  - el veredicto («Gana X», «Empate») y la doble oportunidad («X o empate»);
  - la «Lectura completa»;
  - los motivos y el aviso de fiabilidad;
  - la lectura de la ficha y sus factores;
  - las bajas.
- **La opción suelta dentro de la frase** («la opción suelta más probable es…») tiene su propio código.
  Antes la web pasaba la etiqueta a minúsculas, y el nombre del club con ella.
- **Formato.** La diferencia de Elo de la lectura salía con punto («45.3 puntos») y ahora sale con
  coma. El «%» de las bajas lleva espacio duro.
- **Plurales** («1 partido», «1 temporada»). El tiempo sin jugar usa los códigos comunes `tiempo.*`,
  que comparte con el tenis.
- **No cambia:** ningún número, y el panel de noticias, que cita artículos de fuera y no se traduce.

## Seguimiento del PR #18, fase C (2): el tenis, en tu idioma (2026-11-24)

- **El tenis escribe sus explicaciones con código** (55 códigos). Cubre la tarjeta (titular y viñetas),
  los motivos de fiabilidad, la lectura de la ficha y sus factores. La web las escribe en el idioma
  elegido; el servidor sigue mandando la frase en español al lado.
- **Piezas anidadas** (`frases` en `server/src/explicaciones/`). Algunas frases se arman con un número
  variable de piezas: «Forma: A; B», las señales físicas de cada jugador, el historial en el torneo,
  el tiempo sin jugar. Cada idioma escribe cada pieza con su catálogo y las une. Si una sola pieza es
  desconocida, la web enseña la frase entera del servidor, no media.
- **Plurales.** «tiene solo 1 partido(s)» pasa a «1 partido» / «3 partidos», y lo mismo con meses y años.
- **El nivel de fiabilidad de la ficha** («fiabilidad media») sale del catálogo por su nivel, no de la
  frase del servidor.
- **Sin cambio en ningún número.** Las probabilidades, los rangos y los umbrales son los de antes.
- **Tests:**
  - el tenis, en `prediction/formatoTexto.test.ts`: sin frases sin código, y cada frase igual a su
    código;
  - las piezas anidadas en los dos idiomas, y una pieza desconocida;
  - Playwright en inglés (`e2e/idioma.spec.ts`).

## Seguimiento del PR #18: pasada final de ui-tester (2026-11-24)

- **A 320 px el selector de moneda del banco ya no desplaza la página.** Iba en la misma fila que el
  banco y empujaba la página 35 px fuera de la pantalla (23 en inglés). Ahora baja de línea.
- **El veredicto de la NFL, en tu idioma.** En inglés la tarjeta decía «Most likely: Gana Cincinnati
  Bengals». Ahora lleva su código (`nfl.veredicto`), y la comprobación de coherencia cubre también los
  veredictos.
- **Anotado y sin hacer** (`docs/plans/seguimiento-pr18-2026-11.md`, «Diferido»):
  - en las fichas de NHL y NFL, en inglés, siguen en español las entradas, el «¿Y si…?», el panel de
    confianza y el aviso;
  - «60.71 %» en el historial de estimaciones, anterior a este trabajo.

## Seguimiento del PR #18, fase G: un aviso que nadie aceptó ya no cuenta como enviado (2026-11-24)

- **El defecto.** Lo aplazado por las horas de silencio se borraba de la cola y contaba como «enviado»
  aunque TODOS los canales lo rechazaran (un 503, un token caducado). El fallo se volvía éxito y el aviso
  se perdía.
- **Ahora,** si ningún canal lo acepta:
  - se queda con su intento y su error;
  - se reintenta con espera (5, 10, 20 y 40 min), hasta 5 intentos o hasta que caduque;
  - un 4xx definitivo (no 408 ni 429) no se reintenta;
  - lo descartado queda anotado.

  Si un canal lo acepta, sale de la cola aunque otro lo rechace, y el rechazo queda en su canal.
- **Migración v32 `intentos-de-avisos`:** `attempts` y `last_error` en la cola, en el libro mayor.
  Aditiva e idempotente, probada desde v31 con avisos dentro.
- **La garantía, dicha como es** (`docs/NOTIFICACIONES.md`): al menos una vez, no «exactamente una vez».
  Una caída tras enviar, o una copia restaurada de antes, lo repite. El webhook lleva la misma cabecera
  `Idempotency-Key` en cada intento, para que el receptor lo descarte.
- **«Enviado» es «aceptado por el canal».** Ningún proveedor confirma que la persona lo vio, y la prueba
  de un canal ya lo dice así.
- **Revisiones.** data-guardian:
  - una versión nueva del mismo aviso, llegada mientras se enviaba la vieja, se borraba sin enviar;
  - una versión nueva heredaba los intentos de la vieja.

  security-reviewer: un `WEBHOOK_URL` con credenciales o un token acababa en el registro de errores. Los
  errores ya no guardan secretos.
- Nada sale a la red en los tests: son transportes de mentira.

## Seguimiento del PR #18, fase F: la importación por CSV dice antes qué entra, qué no y qué se pierde (2026-11-24)

- **Vista previa** (`POST /api/bets/import/preview`, que no escribe nada). Dice, fila a fila:
  - qué entraría y qué no, con la línea, el campo y un código que la web traduce;
  - qué columnas no se leen;
  - qué filas pasan del límite de 1.000, que antes se ignoraban en silencio.
- **La web:** pegar o elegir el fichero → «Revisar» → «Importar N».
- **Importar vuelve a leer y validar todo desde cero:** una vista previa no autoriza nada.
- **Avisos que no impiden importar:**
  - el enlace a la estimación original no se puede restaurar: un id de instantánea es de su
    instalación y nunca se engancha a otra;
  - posible duplicado: idéntica en fecha, deporte, evento, mercado, selección, cuota e importe a una
    apuesta guardada o a otra fila; no se descarta en silencio;
  - liquidada sin fecha de liquidación: los límites de pérdida no sabrán su día.
- **La fecha de liquidación del CSV se conserva**, si es un instante ISO con zona coherente con la
  colocación. Antes se cambiaba por la hora de la importación, y un histórico importado dejaba los
  límites «sin evaluar» hasta el lunes.
  - Una fecha a secas o una hora sin zona no se adivinan.
  - Una apuesta que entró ya liquidada en su instalación sigue sin día conocido.
- Revisado por data-guardian: 1 alto, 1 medio, 3 bajos y 1 informativo, arreglados o con destino en el
  plan.
- **Revisión de seguridad:**
  - una cabecera de 110.000 columnas bloqueaba el proceso 1,8 s, porque se buscaba en ella en cada
    celda;
  - la vista previa devolvía todos los nombres de columna desconocidos.

  Ahora las columnas se leen una vez por fichero y se devuelven como mucho 50 nombres.

## Seguimiento del PR #18, fase C (1): explicaciones con código, en tu idioma: NHL, UFC y NFL (2026-11-24)

- **Antes,** el titular, las viñetas, los avisos de fiabilidad, la «lectura» y los factores de cada
  deporte llegaban del servidor como frases en español, y en inglés se leían en español.
- **Ahora** cada frase lleva al lado un código estable con parámetros tipados
  (`server/src/explicaciones/`). La web la escribe en el idioma elegido con su catálogo
  (`explica.<código>`) y los formatos del idioma. Los nombres de equipos y luchadores van tal cual.
- **Hechos:** NHL, UFC y NFL. Son 50 códigos, con titular, viñetas y avisos; en la NFL, también la
  lectura y los factores.
- **Faltan** tenis, fútbol, baloncesto y béisbol: siguen en español, con el mismo mecanismo de reserva.
- **Compatibilidad.** El servidor sigue mandando las frases en español de siempre, escritas con el mismo
  catálogo. Cambio cosmético: el «%» y los rangos llevan espacio duro.
- **Reserva.** Un código desconocido enseña la frase del servidor, nunca una clave.
- **Vigilancia.**
  - `web/src/i18n/explicaciones.test.ts` falla si un código nuevo no tiene su frase en `es.ts` (la
    misma del servidor) y en `en.ts` (traducida, con los mismos parámetros).
  - En cada deporte estructurado, un test comprueba que cada frase de la API es la escritura de su
    código.
- **No cambia ninguna probabilidad.**

## Seguimiento del PR #18, fase B: la contabilidad del riesgo, exacta, por moneda y por día de liquidación (2026-11-24)

El contrato está en `server/src/staking/contabilidad.ts` (`riesgo-v1`), y las decisiones y su revisión en
`docs/plans/seguimiento-pr18-2026-11.md`. Los porcentajes de los límites, Kelly, los topes y el modelo
no cambian.

**Lo que estaba mal, reproducido antes de arreglarlo** (`staking/riesgo.test.ts`, en `92339dc`)
- Los límites de pérdida calculaban con coma flotante: 4,75475 en vez de 4,75.
- Un cashout sin importe valía 0: «por debajo del límite» sin saberlo.
- Se sumaban euros y dólares: 30 € y 30 $ contaban como 60 de lo mismo.
- La exposición pendiente también sumaba monedas: 110 en vez de 40 €.
- Una pérdida contaba el día en que se COLOCÓ la apuesta, no el día en que se perdió. Una apuesta del
  domingo perdida el lunes no contaba en la semana del lunes.
- El día y la semana se cortaban con la hora del servidor y no con la de la política.
- Corregir el resultado de una apuesta ya liquidada la «liquidaba» de nuevo, con la hora de la
  corrección.
- El tope por día comparaba el día del partido con lo pendiente agrupado por día de colocación: el
  sábado podía quedar en el 9 % con un tope del 6 %.

**Ahora**
- **Dinero exacto en céntimos**, con el mismo pago que el registro y la exportación (`dinero.ts`). El
  límite es −⌈banco × %⌉ en céntimos, la misma comparación que antes con pérdidas en céntimos.
- **Monedas separadas.**
  - La cartera de Mis apuestas tiene moneda, junto al importe del banco, y la API la recibe
    (`/api/staking/book?moneda=`).
  - Lo de otra moneda no cuenta.
  - Lo sin moneda puede contar y se trata como tal.
  - Sin moneda en el banco no se atribuye nada.
  - Sin tipos de cambio.
- **El día en que se liquidó, en la zona de la política** (APP_TIMEZONE o la del servidor), de lunes a
  domingo. Una apuesta que entró ya liquidada días después de colocarse no tiene día conocido, y no se
  inventa.
- **Lo que no se sabe, con cotas.** El veredicto puede ser «alcanzado», «por debajo» o «sin evaluar».
  «Sin evaluar» no apuesta, y la cartera dice por qué: qué falta y en cuántas apuestas. Un dato que falta
  nunca vale 0.
- **El tope por día cuenta lo pendiente en el día de su partido.** Si no se sabe ese día, cuenta en el de
  cualquiera.
- **Una APP_TIMEZONE mal escrita** deja los límites sin evaluar, y lo dicen `npm run doctor` (error) y el
  servidor al arrancar.
- **Un banco ilegible** (`?bankroll=abc` o con tres decimales) da 400. Antes se cambiaba por 1000 en
  silencio.
- **verify:data y el ejemplo de `npm run staking`** ya no leen las apuestas personales de la instalación
  para comprobar las puertas.

**Cambia, a sabiendas**
- Con APP_TIMEZONE distinta de la zona del servidor, el banco de papel y las estrategias cortan el día
  en APP_TIMEZONE, también en políticas ya guardadas. Es el mismo calendario para todos los bancos.
- Un beneficio que falta en el papel o en una estrategia deja el periodo sin evaluar en vez de contar 0.
  `settle()` nunca lo deja nulo.
- La fecha de colocación por defecto es «hoy» en APP_TIMEZONE.

**Revisiones.** quant-reviewer: 6 hallazgos (2 medios, 3 bajos, 1 informativo); data-guardian: 3 bajos y
2 informativos. Arreglados o con destino en el plan. Lo que no se arregla aquí:
- importar el `settled_at` del CSV, que va a la fase F;
- las apuestas corregidas antes de este cambio, que no se pueden reparar sin inventar fechas.

## Seguimiento del PR #18, fase A: la línea base y la documentación, reconciliadas (2026-11-23)

Plan, matriz y hallazgos en `docs/plans/seguimiento-pr18-2026-11.md`. Rama local
`claude/seguimiento-pr18`, desde `92339dc` (cabeza del PR #18, sin fusionar).

- **Línea base real en `92339dc`, el 23-nov:**
  - servidor 801/801, web 148/148 y Playwright 208/208;
  - `verify:data` 533/533 y `audit` 6007/6007, sobre una copia temporal de la release;
  - el `audit` baja de 6047 (21-nov) a 6007 solo por el calendario: la copia está congelada y hay 21
    partidos próximos en la ventana en vez de 31.
- **`web/src/lib/dinero.ts` es una copia idéntica de `server/src/dinero.ts`**, vigilada por un test, y
  no una reexportación como decía el comentario de los dos ficheros. Corregido el comentario.
- **Cifras del plan del PR 17 con su fecha y su commit.** Las de `0aeafcd` (20-nov) se conservan y se
  añaden las de `92339dc`. El informe del 20-nov lleva una nota: lo que decía «en parte» lo cerró
  `92339dc`.
- **Pistas de riesgo confirmadas en el código:** coma flotante, cashout sin importe tomado como 0,
  monedas sumadas, día de colocación en vez de liquidación, y la hora del servidor. Se arreglan en la
  fase B, cada una con un test que falle antes.

## Revisión del PR 17, lo que quedaba abierto: zona, idioma, etiquetas, desplegable y desglose (2026-11-21)

Sigue a la entrada de abajo. Destino de cada punto en `docs/plans/revision-pr17-2026-11.md`.

**G1. La zona elegida, en lo que faltaba**
- Los días de «¿Acertó?» se cortan en la zona de Ajustes: la web la manda (`/api/recent-results?zona=`)
  y el servidor corta a su medianoche (`today.ts`). Antes era la hora del servidor. Una zona inválida
  no rompe: se usa la del servidor y la respuesta dice `zona: null` (`recent/zona.test.ts`).
- Las horas sueltas de tarjetas, paneles y pestañas pasan por `formatearInstante` (la zona elegida).
- Un DÍA de calendario ya no se trata como instante (`diaDeCalendario`, `lib/diaCalendario.test.ts`,
  que corre en Nueva York):
  - la píldora de estado decía «datos hasta el 19» con datos hasta el 20 al oeste de UTC;
  - «Datos de» decía agosto para un archivo que llega al 1 de septiembre.
- Lo que queda con `toLocale*String` son números (sin zona) y etiquetas de días de calendario.

**G2. Textos del servidor, traducidos por id**
- Ajustes: las descripciones de los 49 interruptores (`funcion.<id>`) y de los 13 trabajos
  programados (`trabajo.<nombre>`) salían en español con la interfaz en inglés. La española del
  catálogo es la del servidor y un test lo vigila, con un interruptor o trabajo nuevo incluido
  (`i18n/funciones.test.ts`). Sin clave, se enseña el texto del servidor.
- Clima de la ficha: el servidor añade `cielo` y `motivoCodigo` (códigos estables) junto a los
  textos de siempre, y la web los traduce (`weather/openMeteo.test.ts`, `lib/clima.test.ts`).
- Siguen en español los motivos de las tarjetas: son frases del modelo con datos dentro.

**F1. De «¿Acertó?» a la ficha**
- Cada fila «registrada antes» lleva su deporte y la clave del registro, y abre su ficha: resultado,
  predicción evaluada e historial pre-partido. Las reconstruidas no tienen registro: sin enlace y sin
  clave inventada (`recent/enlace.test.ts`, e2e F1).

**Arreglado, anterior a este cambio**
- Etiquetas de apuestas por CSV: la exportación las escribe como lista JSON y la importación las leía
  como una sola. Ahora entra la lista; una celda a mano sigue separándose por `|` o `;`. Las dos
  vías y la API usan la misma regla (`normalizarEtiquetas`: sin repetidas, 30 caracteres, 12 como
  mucho). Antes, una celda a mano entraba sin recortar (`bets/dinero.test.ts`).
- La importación por CSV no validaba como la API: una fila con deporte «foo», mercado «bar», cuota
  5000, estado «zzz», probabilidad 2 o un cashout sin importe entraba en el libro mayor. La
  validación de POST /api/bets pasa a `bets/validar.ts` y cada fila pasa por ella; lo que no pasa se
  devuelve con su línea y su campo. Un número opcional ilegible (`55%` en model_prob) se sigue
  rechazando, no se guarda como vacío (`bets/importar.validacion.test.ts`). Lo vio el data-guardian.
- El desplegable de la píldora de estado se salía de la pantalla a 390 y 320 px: en la cabecera se
  abre hacia la izquierda y no pasa del ancho de la pantalla (e2e «ui-tester 7»).

## Revisión del PR 17, fases B a G: lo que se puntúa, el dinero exacto, estados que no mienten, la ficha en orden, lo personal, zona, idioma y silencio (2026-11-20)

Plan, matriz y destino de cada hallazgo en `docs/plans/revision-pr17-2026-11.md`.

**B1. Una sola predicción evaluada** (`server/src/evaluation/evaluada.ts`, política
`final-congelada-v1`)
- Antes, «¿Acertó?», los resultados recientes y la evaluación en vivo puntuaban la publicación
  original, mientras el historial llamaba «evaluada» a la final congelada. Con 20/20/60 publicado,
  60/20/20 congelado y el local ganando, la app contaba un fallo y señalaba como evaluada la
  instantánea que acertaba.
- Ahora se puntúa la final congelada antes del inicio. Sin ella, la publicación, marcada «legado» y
  contada aparte. Una final ilegible se excluye y se cuenta.
- La misma regla vale para el veredicto de la ficha (`/api/resultado`, que ahora dice qué se puntuó),
  los resultados recientes, la evaluación en vivo (con recuentos por tipo), la exportación (columnas
  `eval_*`) y la etiqueta del historial.
- Destacados, el banco de papel, las estrategias y la deriva no cambian: actúan al publicar.
- Arreglado de paso, tras la revisión quant:
  - en el tenis, una final con los jugadores al revés se reordena; si los nombres no casan, se
    excluye;
  - un partido excluido ya no vuelve a entrar como reconstruido;
  - una publicación tardía queda fuera en todas las vías;
  - cinco de las siete consultas de la exportación de predicciones nombraban columnas que no existen
    y caían a `SELECT *`, sin columnas comunes y, en el baloncesto, sin `match_key`.
- En la copia de datos reales no hay predicciones en vivo resueltas: ninguna cifra real cambia hoy.

**B2. Dinero exacto** (`server/src/dinero.ts`, y su copia idéntica en `web/src/lib/dinero.ts`)
- Apuesta y cuota como fracciones decimales exactas y un solo redondeo al céntimo, la mitad hacia
  arriba.
  - 1,02 a 1,25 paga 1,28 (antes 1,27 en el servidor).
  - 1,05 a 2,30 paga 2,42 (antes 2,41 en la vista previa).
  - 3 a 1,005 paga 3,02 (antes 3,01 en los dos).
- Vista previa, API, resúmenes (sumados en céntimos enteros) y exportación de apuestas (columnas
  `pago_bruto` y `neto`) dicen lo mismo. No se reescribe ninguna apuesta guardada.

**B3. Lo guardado, sin mentir**
- Una lectura de `/api/guardadas` por pantalla, con estados explícitos (`web/src/lib/remoto.ts`).
- Si la lectura falla, la ficha dice «No se pudo comprobar si está guardada · reintentar» en vez de
  «Guardar». Partidos avisa de que «Guardados» puede estar incompleto.

**B4. Filtros a la vista**
- Cada filtro activo (competición, búsqueda, «Guardados», umbral, orden) es una etiqueta que se
  quita.
- Una competición sin partidos dice «Ningún partido de NHL en la competición khl…», no «No hay
  partidos de NHL».
- Fecha, deporte, competición y quitar un filtro se pueden deshacer con «atrás».

**B5. Procedencia en cada fila**
- La hora de la estimación, siempre a la vista.
- «Procedencia» despliega la versión del modelo, de dónde sale el partido (casa, calendario oficial o
  demostración) y la fuente, casas y frescura de las cuotas. Lo que no se sabe dice DESCONOCIDO.
- Un partido empezado dice «Empezado», nunca «en directo».

**C. Partidos**
- Los filtros en orden: fecha → búsqueda y competición → deporte → filtros activos → recuento.
- Densidad cómoda o compacta, recordada en este navegador y fuera de la URL.
- Estados de carga reutilizables (`components/ui/carga.tsx`): en Ajustes, los interruptores, las
  cadencias y los canales de aviso decían «Cargando…» para siempre, o nada, cuando la petición
  fallaba. Ahora dicen «No se pudo cargar…» con «Reintentar».

**D. La ficha**
- En el orden del brief: veredicto → estimación vigente con su hora y versión → «Lo que este número
  no es» → entradas → historial → mercado → «Lo que puedes hacer».
- **D1.** El historial resume original → última con Δpp por resultado, si cambió el favorito y qué
  versiones del modelo intervinieron, y marca la «última» y la «evaluada».
- **D2.** En pantallas de 1280 px o más, un partido se abre en un panel lateral sin salir de la
  lista. Escape, el fondo o «atrás» lo cierran y el foco vuelve a la fila. La página completa sigue
  ahí.
- **D3.** Un partido de demostración no enseña mercado: no hay cuotas reales con las que comparar.

**E. Lo personal**
- **E1.** «Seguidos» (avisos) y «Guardados» (estimaciones guardadas) son filtros distintos.
- **E2.** Vistas guardadas de Partidos: nombre, aplicar, renombrar y quitar. «Hoy» sigue siendo hoy.
- **E3/E4.** `/guardadas` («Mis estimaciones guardadas») pone cada guardada al lado de la última
  registrada, con Δpp, y deja una nota personal que se puede escribir, cambiar o borrar. La
  instantánea no se toca.
- **E5.** Una apuesta se puede apuntar desde la ficha enlazada a la estimación vigente.
  - El enlace se valida al crear y al cambiar deporte o partido.
  - Las apuestas de antes quedan sin enlazar, y Mis apuestas lo dice.
- **Migración v30**, solo aditiva: `bets.snapshot_id`, `saved_predictions.note` y `note_updated_at`.
  `verify:data` comprueba que cada enlace apunta a una instantánea del mismo deporte y partido.

**F. Rendimiento y Mis apuestas**
- **F1.** Rendimiento empieza por «Cómo se mide»: la política, las cohortes, el periodo, la muestra y
  que acertar no es ganar dinero. Va con una tabla por deporte de evaluadas con la final, legado y
  fuera.
- Los paneles que fallaban en silencio (alertas, riesgo, modelos en la sombra, versiones,
  experimentos) lo dicen y se pueden reintentar.
- **F2.** Mis apuestas filtra abiertas o liquidadas. La pastilla del deporte elegido ya no
  desaparece con el filtro puesto.

**G. Zona, idioma y horas de silencio**
- **G1.** La zona de Ajustes vale en los formateadores comunes (fechas, horas y días), también a
  medianoche y con el cambio de hora; una fecha inválida sale «—».
- **G2.** Los errores de validación de las apuestas llegan con un código estable y la web los enseña
  en el idioma de la pantalla.
- **G3.** Horas de silencio opcionales para los avisos externos (Ajustes › Notificaciones).
  - En la zona elegida, también si la ventana cruza la medianoche.
  - Suprimir, o aplazar al final de la ventana: una vez por aviso, y caduca en las horas que se
    elijan.
  - La bandeja lo recibe todo y «Enviar prueba» nunca se calla.
  - Migración v31, solo aditiva: la cola `notification_pending`.

**Segunda revisión quant**
- La deriva sale de las publicaciones, sin pasar por la política.
- `/api/prematch` aplica la regla de la publicación tardía.
- La evaluación por horizontes se orienta como el registro.
- Lo arriesgado en las medias deja el ROI exacto, y las apuestas antiguas suman igual en apostado y
  en beneficio.

**B6.** La documentación decía que el fútbol registra predicciones de demostración. Era falso: todos
los deportes registran solo partidos reales (evidencia en `docs/plans/rediseno-2026-11.md`). No se
cambió código.

## Rediseño de noviembre: un explorador de partidos, menos ruido, más verdad (2026-11-19)

Plan, matriz de requisitos y relevo en `docs/plans/rediseno-2026-11.md`.

**Navegación**
- Tres destinos: **Partidos** (`/partidos`, la raíz), **Rendimiento** (`/confianza`) y **Mis apuestas**
  (`/apuestas`).
- Los siete deportes quedan como «Análisis por deporte», en la barra lateral o en «Más» del móvil. Sus
  rutas siguen igual, y también los atajos 1–0.
- Destacados, Informes, Bandeja, Ajustes, Diagnóstico y Glosario pasan a secundarios.

**Explorador**
- `GET /api/partidos` (`server/src/partidos/explorador.ts`) da una sola lista de los siete deportes. Cada
  fila lleva por separado:
  - el origen del partido (real o demostración);
  - la predicción (la última instantánea guardada, con su hora y su versión de modelo);
  - las cuotas (de casa o de demostración, con la hora en que se recibieron).
- No recalcula modelos.
- Lo que no entra:
  - un partido con el mismo participante a los dos lados va a cuarentena (T01);
  - un duplicado sale una vez;
  - una distribución imposible sale sin predicción (T07).
- «Hoy» y «Mañana» se cortan en la zona de quien mira (T22). La zona se elige en Ajustes.
- La página `pages/Partidos.tsx` agrupa por día y competición, con la probabilidad del modelo al lado de
  cada participante y el empate solo en el fútbol.
- Deporte, fecha, competición, búsqueda, «Guardados», orden y umbral van en la URL, con «Quitar filtros»
  y un estado vacío por motivo.
- La ventaja del mercado se deja para la ficha: la lista no tiene columnas de cuotas vacías.

**Fuera lo duplicado**
- La tabla «Los partidos» (SlateTable) y el panel «Hoy» ya no salen encima de cada pestaña.
- «¿Acertó?» vive en Rendimiento.

**Procedencia y nombres**
- La píldora de estado describe el servicio («Datos al día», «Sin proveedor de cuotas»), no un «Cuotas
  reales · N peticiones» global.
- Con cuotas de demostración no hay barra de mercado, «Posible value» ni línea de mercado (T04).
- «Cuota mínima» pasa a **cuota justa del modelo** y «Devolvería» a **pago si gana (con la apuesta)**.
- La incertidumbre del modelo se llama así (±pp, traducida en el navegador; antes llegaba en español
  del servidor). La capa de confianza pasa a **solidez de la estimación** (sólida, con reservas, frágil):
  ninguna de las dos dice «confianza alta».

**Rendimiento**
- El titular y la franja de días cuentan solo lo **registrado antes del partido** y con el mismo alcance
  que la lista (deporte y cohorte).
- La **reconstrucción histórica** va aparte y no se suma.
- «Por puro azar» pasa a decir sus supuestos: probabilidades exactas y partidos independientes. No es
  una comparación con otro modelo.

**Ficha del partido**
- «Lo que usó el modelo»: las entradas guardadas con la última estimación; lo que faltaba sale como
  DESCONOCIDO.
- «Historial de la estimación»: cada instantánea con su hora, versión y papel (original, revisión o la
  que se evalúa). La evaluada es la congelada en `prematch_final`.

**Mis apuestas**
- Moneda por apuesta (EUR, USD o GBP; las antiguas quedan sin indicar).
- El resumen nunca suma monedas (T29) y, si hay varias, se elige cuál ver.
- Pago bruto y neto en céntimos exactos: 100 a 2,06 da pago 206 y neto 106 (T27); perdida, 0 / −100;
  anulada o push, 100 / 0 (T28).
- Nuevo estado «push».
- Como mucho 2 decimales en el importe, y monedas validadas (T32).
- Enlace para exportar lo propio.

**Guardar una estimación (FAV-3)**
- En el historial de la ficha, «Guardar esta estimación» guarda una referencia a esa instantánea.
  Se guarda en la tabla nueva `saved_predictions` del libro mayor; la instantánea nunca se toca.
- El partido entra en «Guardados» de Partidos.
- Seguir un partido ya no finge el éxito si el servidor falla: lo dice y se puede reintentar (T24).

**Migración v29 (libro mayor, aditiva)**
- `bets.currency`: las apuestas de antes quedan NULL, sin moneda inventada.
- `saved_predictions`.
- La revisión data-guardian encontró que la columna no habría llegado a las bases ya existentes (solo
  a las nuevas). La v29 llama ahora a `addMissingColumns`, y lo prueba `db/v29.test.ts`, que reabre
  un libro mayor de v28.
- Despliegue: arrancar el servidor aplica la v29. Para volver atrás, la copia diaria del libro mayor
  (la tabla nueva y la columna solo se añaden; ninguna fila cambia).

**Tras la revisión ui-tester**
- Las filas de demostración sin estimación dicen que la ficha la calcula. Las de demostración no se
  registran; antes decían «todavía», como si fuera a llegar.
- Con cuotas de demostración no queda ni el título de la barra de mercado.
- «odds demo» pasa a «cuotas de demostración».
- El banco de papel cuenta en unidades, no en «$».

**Seguridad y datos**
- La exportación CSV neutraliza las fórmulas (`=`, `+`, `-`, `@`, tab y CR).
- La importación quita ese apóstrofo, así que la ida y vuelta conserva el texto.
- El fútbol no guarda un partido con el mismo club a los dos lados, y Diagnóstico lo enseña.

**Campana**
- Cuenta solo lo accionable de 7 días (aviso o importante, o de un partido seguido), con cada aviso
  repetido una vez, y como mucho «9+». La bandeja sigue teniéndolo todo.

**Copia**
- Los comandos (`npm run …`, `.env`) salen de las vistas normales. Diagnóstico tiene un bloque «Puesta
  en marcha» con ellos y la lista de partidos en cuarentena.
- Quitado el código que quedó sin uso: `SlateTable` y `lib/slate.ts`.
- Diseño: superficies grafito, acento menta solo para lo seleccionado, contraste medido (`tokens.test.ts`).

## Fútbol: un club que openfootball partió en dos vuelve a ser uno (2026-11-18)

Hallazgo A del nocturno (`docs/plans/nocturno-datos.md`).

- **El fallo.** openfootball cambia a veces cómo escribe a un club de una temporada a otra («Bayer
  Leverkusen» en 2019-20, «Bayer 04 Leverkusen» después; «SL Benfica» → «Sport Lisboa e Benfica»; «PSV
  Eindhoven» → «PSV»), y cada grafía era un id. Para el modelo eran dos equipos, y el Elo del segundo
  empezaba de cero. Con los datos reales, **24 clubes en 7 ligas**, entre ellos Leverkusen, Benfica,
  Sporting, Braga, PSV, Feyenoord, AZ, Real Sociedad, Betis, Rennes, Atalanta, Lazio y Bologna.
- **Ahora** `unificarClubesPartidos` (`football/ingest/clubesPartidos.ts`) se ejecuta tras openfootball y
  antes de football-data. Une dos ids de una liga si se cumple todo esto:
  - nunca coinciden en una temporada;
  - uno va después del otro;
  - los nombres encajan: las palabras de uno están en el otro, sin contar números, o una es la sigla de
    varias («SL» = «Sport Lisboa»);
  - si hay temporadas de hueco entre los dos, el nombre nuevo contiene entero al viejo;
  - es la única pareja posible de los dos;
  - ninguno es el filial del otro: una marca de filial («B», «II», «Castilla», «Jong», «U23»…) en un nombre
    y no en el otro descarta la pareja. «Villarreal CF B» no es «Villarreal CF», pero «Willem II» sí es
    «Willem II Tilburg», porque los dos llevan «II» (revisión data-guardian).
- **Se queda el id más reciente.** Es el de los partidos de ahora y el del libro mayor, así que nada vivo
  cambia de id. Las filas del viejo pasan al nuevo en las tablas de la historia (partidos, próximos,
  jugadores, noticias, alineaciones, ClubElo, calendario y alias), nunca en el libro mayor, y el nombre
  viejo queda como alias para que no se vuelva a partir.
- **Lo que no une:**
  - Paris FC y el PSG: juegan la misma temporada;
  - el Chievo Verona (hasta 2021) y el «Verona» de 2027, que es el Hellas: tras el hueco, el nombre nuevo
    no contiene al viejo.
- **Con datos reales:**
  - reconstruido el fútbol desde cero, une exactamente esos 24, y la única pareja posible que queda es la
    del Chievo;
  - mismos 33.632 partidos y 32.312 cuotas, y 24 equipos menos (469);
  - el Leverkusen pasa a ser un equipo con 247 partidos (antes 213 + 34), el PSV con 242 y el Benfica con
    249;
  - en una copia de la release publicada, una actualización incremental los une igual, y en el libro mayor
    solo cambia el registro de ejecuciones de `update-data`.
- **Predicciones con un id que ya no es un equipo.** La liquidación (`resolveFootballPredictions`) traduce
  ese id por el índice de nombres, con los alias y solo por coincidencia exacta, y vuelve a buscar el
  partido. Casos:
  - una casa escribía «SC Cambuur», que caía en el id viejo `cambuur`, mientras el Cambuur de 2026-27 ya
    era `cambuur-leeuwarden`: esa predicción no se liquidaba nunca, ni antes de unirlos;
  - una predicción guardada con un id que football-data dio de alta aparte («napoli»; F3 de la revisión del
    14 de noviembre).

  La fila del libro mayor conserva sus ids: solo se le pone el resultado.
- **El mismo partido no se registra dos veces porque cambie un id** (revisión data-guardian). Una predicción
  pendiente con el id viejo y la siguiente con el nuevo tenían `match_key` distinta, y el partido contaba
  doble en el historial y la calibración. Ahora, si el mismo partido (`upcoming_id`) ya está registrado ese
  mismo día, vale la primera, como ya hace `ON CONFLICT`. Un aplazamiento cambia el día, y se sigue
  registrando.
- **Pruebas:** `football/ingest/clubesPartidos.test.ts` (9).
- **Sin comprobación nueva en `verify:data` de momento.** El CI comprueba la release publicada, que aún
  tiene los clubes partidos hasta que el nocturno la vuelva a publicar desde `main`.

## Primera release de datos publicada, y la auditoría con datos de verdad (2026-11-16)

- **«Datos» pasa por primera vez** (ejecución 39, lanzada a mano en la rama con `0cf7d00`), y publica
  `data-latest`: `history.db.gz`, 9,2 MB, SHA-256 `c0689cf2…`. Hasta ahora `npm run fetch-data` no tenía
  nada que bajar.
- **Comprobado de punta a punta:** `npm run fetch-data` en una carpeta vacía baja, verifica e instala la
  release (39 MB: 42.262 partidos de fútbol, 30.842 de tenis, 7.424 de la NFL…), y `verify:data` sobre ella
  pasa 532 de 532.
- **`npm run audit` con datos de verdad** pasa de 4 comprobaciones a 6.047, y destapó una:
  - «El margen y la probabilidad apuntan igual» fallaba en Alabama A&M–Alabama (NCAA), con p = 0,50158 y
    margen 0. No había contradicción en el modelo: el margen se redondea a una décima, y con un Elo casi
    empatado sale 0,0, que no tiene signo.
  - Ahora un margen 0 solo es coherente con una probabilidad a menos de un punto del 50 %.
  - Sigue cazando el fallo de verdad: con el signo del margen invertido a propósito en `predict.ts`, fallan
    45 comprobaciones.
- El nocturno programado corre en `main` con el código de antes y seguirá fallando, sin tocar la release,
  hasta que estos cambios lleguen a `main`.

## El nocturno «Datos», sin fallos: forfaits, fechas de openfootball y la NCAA (2026-11-16)

Los dos fallos que quedaban (6 y 7, baloncesto) y dos hallazgos de fútbol (B y C) que salieron al medir
(`docs/plans/nocturno-datos.md`). Los de baloncesto se vieron con los ejemplos de la entrada anterior, en
una ejecución de «Datos» en la rama, sin publicar, con las fuentes reales. Esa misma ejecución dio por
buenos los fallos 2 a 5 en GitHub, Liga MX incluida.

- **Forfaits de la NCAA femenina (fallo 7).** Los 13 «marcadores fuera de rango» eran todos 2–0 (USC 2–0
  Northwestern, 16/1/2025…): forfaits que ESPN da por partidos acabados. Entraban en los ratings como
  victorias por 2. Ahora `parseSchedule` (`basketball/ingest/espn.ts`) los salta, porque en un partido
  jugado nadie acaba con 0 puntos, y el log los cuenta. Pruebas: `basketball/ingest/espn.test.ts`,
  fallaban las 2.
- **«200 partidos duplicados» que no lo eran (fallo 6).** La NCAA masculina y la femenina dan el mismo id a
  una universidad, y la comprobación buscaba duplicados sin la liga en la clave. Todos los ejemplos eran el
  partido masculino y el femenino del mismo día (Villanova–Notre Dame: ncaab 72-74, ncaaw 75-99).
  - Ahora la clave lleva la liga, como el `UNIQUE` de las tablas.
  - Una comprobación nueva busca lo que sí sería un duplicado: el mismo partido, con el mismo marcador, en
    dos ligas. La NCAA masculina y la femenina no cuentan entre sí, porque comparten ids por diseño y un
    marcador igual el mismo día sería casualidad.
  - Probado en copias desechables: el mismo enfrentamiento con otro marcador pasa, y el mismo partido en
    dos ligas falla.
- **openfootball fecha un año antes 143 partidos de julio de 2020 (hallazgo B).** El error viene del JSON
  que publica openfootball: las jornadas 32 a 38 de la Premier 2019-20 salen en julio de 2019, antes de la
  jornada 1 (9 de agosto de 2019). Lo mismo con 77 partidos de la Championship.
  - Ahora `parseOpenFootball` mueve un año un partido de jornada numerada mayor que 1 fechado antes del
    primero de la jornada 1, y lo dice.
  - No toca las ligas que empiezan en julio (Liga MX, Ligue 2) ni lo que no lleva jornada numerada.
  - Solo mueve jornadas tardías, con número por encima de la mediana del fichero: la vuelta de una
    eliminatoria colada antes de la jornada 1 no se lleva un año hacia delante.
  - En una base que ya existe, la fila de la fecha vieja se mueve a la nueva, o se borra si ahí ya está la
    de football-data. Antes, una pasada incremental dejaba el partido dos veces (revisión data-guardian,
    B1). Con datos reales, una base vieja solo con openfootball se queda en 380 + 552 partidos, con 0 antes
    de su temporada. Una con football-data pasa de 446 + 629 a 380 + 552, con 0 parejas repetidas y las
    cuotas intactas.
  - Con datos reales mueve exactamente esos 143. Pruebas: `football/ingest/openfootball.test.ts`, fallaban
    la primera y las dos de la revisión.
- **El mismo partido con fecha distinta en cada fuente (hallazgo C).** 51 partidos tenían en football-data
  la fecha a 1–3 días de la de openfootball, o la del aplazamiento (Juve Stabia–Bari, 29/10 y 4/12/2025), y
  entraban dos veces. Ahora se juntan si se cumple todo esto:
  - en su fecha no hay gemelo;
  - hay exactamente un partido de la misma pareja, temporada y marcador a 45 días o menos;
  - la pareja sale una sola vez en football-data esa temporada.

  Se quedan la fecha de openfootball y las cuotas de football-data. Prueba nueva en
  `footballData.test.ts`, que fallaba. En una base hecha antes de este cambio, esos partidos siguen en dos
  fechas hasta `npm run update-data:fb -- --rebuild` (ver las precauciones de la entrada del 14 de
  noviembre).
- **Con datos reales**, reconstruido el fútbol desde cero: de 271 parejas repetidas en una temporada quedan
  77, que son las eliminatorias de ascenso de openfootball. 32.399 partidos, con las 32.312 cuotas puestas.

## verify:data dice qué partidos fallan, no solo cuántos (2026-11-16)

Para diagnosticar los fallos 6 y 7 del nocturno «Datos» (`docs/plans/nocturno-datos.md`). Hasta ahora solo
decían «199 claves repetidas» y «13 partidos fuera de rango». Ahora dan hasta 6 y 8 ejemplos, con liga,
fecha, equipos, marcador y temporada. Así se ve si una clave repetida es el mismo partido metido dos veces o
dos partidos de ligas distintas. Lo que se comprueba no cambia.

## Fútbol: football-data.co.uk ya no duplica equipos ni partidos (2026-11-14)

Los fallos 2 a 5 del nocturno «Datos» (`docs/plans/nocturno-datos.md`), con la revisión de data-guardian
aplicada.

- **El fallo.** `ingestFootballData` daba a cada club el id `slugify(nombre de football-data)`
  («Man United» → `man-united`, «Brighton» → `brighton`) y no lo resolvía contra los ids que ya había
  creado openfootball. Solo se fundían los clubes cuyo slug coincidía por casualidad; el resto entraba dos
  veces, con ids distintos. Medido con las CSV reales de las 12 divisiones (2019-20 a 2026-27):
  - 208 de 421 nombres no casaban;
  - 55.022 partidos en vez de 32.593 y 652 equipos en vez de 449;
  - `verify:data` fallaba con «equipos que nunca se cruzan» y «clubes con dos ids», como en CI.
- **Ahora lo dicen los partidos.** El mismo partido está en las dos fuentes (misma liga, día y marcador):
  - cada partido de football-data con un solo gemelo en openfootball vota qué id es cada nombre;
  - se vota por temporada (openfootball cambia de id entre temporadas para algunos clubes);
  - solo cuenta con 3 votos o más y el 90 %;
  - una temporada que openfootball no tiene toma el id de la más cercana;
  - si no hay nada, se da de alta como antes, y el log dice cuáles (Celta B, Cottbus, Verona…).

  Sin tabla de alias escrita a mano. El nombre formal de un equipo que ya existe no se pisa con el corto
  de football-data. Dos nombres nunca acaban en el mismo id en una temporada, tampoco por las vías de
  respaldo.
- **Lo aprendido se guarda** en `fb_team_aliases` (migración 28, en la historia), y `buildTeamIndex` lo usa
  sin tapar ningún nombre que ya resolvía.
  - Revisión data-guardian, F1: sin esto, las casas de apuestas y ClubElo dejaban de encontrar a «Napoli»,
    «Lyon» o «Bayern Munich» en una base nueva, y sin `home_id` no se registra la predicción del partido.
  - Con nombres al estilo de las casas, resuelven 97 de 99, y al id de openfootball. Antes resolvían 94, y
    al duplicado.
  - `--rebuild` borra también los alias de la liga.
- **Resultado con datos reales:** 32.593 partidos, las 32.312 cuotas puestas, 449 equipos y 421 alias;
  `verify:data`, 527 de 527.
- **Liga MX y Ligue 2 2022–2024** (`KNOWN_SEASON_GAPS`): la excepción vale ahora solo si football-data no ha
  llegado a esa liga. Si ha llegado, esas temporadas tienen que estar. Antes, el nocturno pedía borrarla.
- **Cambio de comportamiento:** las CSV de una liga se leen todas antes de escribir. Una mal formada deja la
  liga sin tocar; antes entraban las temporadas anteriores a ella. Un partido que quedara de un club contra
  sí mismo no se guarda, y se cuenta en el log (0 con los datos reales).
- **Si tu base ya tiene los duplicados** (corriste `update-data:fb` con football-data alcanzable), el
  arreglo no los quita solo, y las pasadas incrementales los arrastran (revisión data-guardian, F2;
  pendiente, en el plan). Rehacerla tiene consecuencias en el libro mayor:
  - las predicciones de fútbol pendientes guardadas con un id duplicado («napoli») ya no se liquidan;
  - un partido que se vuelva a predecir con el id nuevo deja una segunda fila.

  Si se rehace: con el servidor parado, sin predicciones de fútbol pendientes y con las fuentes
  alcanzables. `npm run update-data:fb -- --rebuild` borra la liga antes de descargar nada.
- **Pruebas:** `server/src/football/ingest/footballData.test.ts`, las primeras de esta ingesta. Fallaban
  las 5 antes de su arreglo.
- **Pendiente**, con números en el plan:
  - las pasadas incrementales sobre una base con duplicados (F2). También empieza en una base limpia,
    incluida la release publicada, cuando football-data va por delante de openfootball. Hoy se dan de alta
    Verona, Cottbus, Angers, Bordeaux o Dijon en las segundas divisiones. Quien baje esa release y
    actualice en incremental los verá partidos en dos cuando openfootball publique esas temporadas;
  - Liga MX, sin ver aquí (F5);
  - openfootball parte algunos clubes entre temporadas (Leverkusen, Benfica, Rennes…);
  - fecha un año antes los partidos de julio de 2020;
  - unos 51 partidos tienen fecha distinta en cada fuente.

## Noticias: «Timber» ya no se adjudica a ciegas (2026-11-14)

Uno de los 7 fallos del nocturno «Datos» (`docs/plans/nocturno-datos.md`), que nunca ha pasado
`verify:data` ni publicado una release.

- **El fallo.** Con los datos de FPL de 2026-27 hay un «J.Timber» (Arsenal) y un «Timber» (Crystal
  Palace). `matchPlayer('timber')` devolvía el del Palace, aunque la función ya decía que dos «Timber» en
  la misma liga son un empate y no se elige. Dos defectos:
  - una coincidencia exacta con un nombre de una sola palabra ganaba aunque otro jugador llevara ese
    apellido;
  - el punto se borraba sin dejar espacio: «J.Timber» quedaba «jtimber» y no emparejaba nunca por el
    apellido. Pasaba con los 36 de 667 jugadores de la Premier con punto en el nombre («J.Timber»,
    «B.Fernandes»…).
- **Ahora:**
  - el punto separa palabras;
  - un nombre de una sola palabra que es el apellido de otro jugador es un empate y no empareja;
  - con el equipo, o con el nombre completo, sí empareja.
- **Pruebas:** `server/src/news/repo.test.ts`, la primera del módulo de noticias. Fallaban 2 de 3 antes
  del arreglo.
- **Con datos reales**, reconstruidos aquí desde las fuentes en una carpeta temporal: `verify:data` pasa
  528 de 528. Las fuentes que esta sesión no alcanza (football-data.co.uk, ESPN) no entran en esa cuenta.

## Las pruebas K10 y N15 ya no dependen de la suerte (2026-11-14)

Visto al comprobar la rama de la auditoría del 5 de noviembre. Solo cambian las pruebas
(`web/e2e/movil.spec.ts`); la app no cambia. Las dos tenían la misma causa: React Router navega en una
transición, así que la URL cambia al tocar, pero la pantalla anterior se queda hasta que llega el trozo de
la nueva. En CI lo tapaba el reintento.

- **K10** («al cambiar de pantalla, la nueva empieza arriba») fallaba 1 de cada 8 en local.
  - Medido: la app hace lo que debe. En 16 de 16 vueltas, Tenis acaba arriba en cuanto llega.
  - La prueba leía la altura una sola vez, tras `waitForLoadState('networkidle')`, que en una SPA no espera
    a nada después de navegar. Si la precarga ociosa del trozo de Tenis no había terminado, aún se veía la
    pantalla anterior.
  - Reproducido de forma determinista: con «ahorro de datos» (sin precarga) y el trozo de Tenis con
    retraso, la lectura única fallaba 6 de 6.
  - Ahora espera a que llegue el trozo y a que la altura llegue a 0, y conserva ese caso: pasa 30 de 30.
  - Sigue cazando el fallo de verdad: sin el `scrollTo(0, 0)` de `App.tsx`, falla 4 de 4 (Tenis se abría a
    301 px).
- **N15** («si se sale de Confianza mientras llega lo de encima…») fallaba 2 de cada 8 en local.
  - Volvía con «atrás» justo al cambiar la URL. Si el trozo de la otra pantalla no había llegado (el
    glosario no se precarga), Confianza no llegaba a irse. Al volver no se pedía nada y la cuenta de
    peticiones no llegaba a 8.
  - Reproducido de forma determinista: con el trozo del glosario 300 ms más lento, fallaba 4 de 4.
  - Ahora espera a que Confianza se haya ido de verdad antes de volver: pasa 6 de 6 con ese retraso y 30
    de 30 sin él.
  - Sigue cazando el fallo de verdad: sin la guarda de `guardar` en `App.tsx` (no guardar la altura
    mientras se vuelve), falla 4 de 4 (el enlace a 413 px antes, a 1.622 después).
- **N10** («atrás» desde el glosario…) da el mismo paso al glosario.
  - Pasó 10 de 10 sola, y por eso al principio no se tocó. Luego falló en una vuelta entera, con la misma
    causa (0 peticiones).
  - Reproducido: con el trozo del glosario 300 ms más lento, fallaba 4 de 4.
  - Mismo arreglo: pasa 6 de 6 con el retraso y 30 de 30 sin él.
  - Sigue cazando el fallo de verdad: sin la vuelta a la altura de `App.tsx`, falla 4 de 4 (el enlace a
    413 px antes, a 1.869 mientras llega lo de encima).
- Ninguna otra prueba lee una sola vez tras esperar a «networkidle» después de navegar dentro de la app.

## Auditoría del 5 de noviembre · temporales del exportador y ajustes de una historia sin filas (2026-11-06)

Dos hallazgos verificados sobre `91c4c04` (`docs/plans/auditoria-5-noviembre.md`). Cada uno, con su prueba
que falla antes.

- **El exportador ya no borra ficheros que no son suyos.** Sus temporales tenían nombre fijo
  (`<destino>.parcial`, `.limpia`) y se borraban sin mirar: una base ajena con ese nombre desaparecía, y dos
  exportaciones a la vez se pisaban. Ahora:
  - cada exportación usa su propio directorio temporal junto al destino y borra solo ese directorio;
  - los restos de otras exportaciones se avisan, no se borran;
  - lo que haya en el destino se vuelve a mirar antes de reemplazarlo;
  - no exporta encima de un destino vacío o ausente con un `-wal` o `-journal` con contenido al lado, ni
    de una base abierta, con meta privada o que sea una copia con fecha;
  - un destino relativo se resuelve desde donde se llama a npm (`INIT_CWD`), no desde `server/`;
  - los restos de una exportación interrumpida en esta máquina se borran, y los demás se avisan.
- **Una historia sin filas ya no pierde los ajustes del dueño al descargar.** Antes se apartaba antes de
  descargar, y sus ajustes de antes de la migración 27 no pasaban a la nueva. Ahora se aparta después, como
  copia consistente, y lo del dueño pasa a la nueva como con `--force`. Si la descarga falla, sigue en su
  sitio. Además:
  - una historia ilegible no se toma por «sin filas»;
  - las copias con fecha no se pisan nunca ni quedan vacías;
  - nada se reemplaza si `history.db` apareció o se abrió durante la descarga;
  - `fetch-data` solo borra sus propios temporales.

## Auditoría paralela del 3 de noviembre · ajustes privados y guardado de interruptores (2026-11-03)

Dos hallazgos verificados sobre `05a8e12` (`docs/plans/auditoria-paralela-3-noviembre.md`). Cada uno,
con su prueba que falla antes.

- **Los ajustes privados del dueño ya no salen ni entran con la historia.** La migración 27 deja en
  `main.meta` una copia de `ajustes.usuario` (el banco personal) y `features.anulaciones` para
  recuperarlas, y esa copia viajaba en la exportación.
  - `db:export-history` quita de la copia exportada toda clave de meta del libro mayor
    (`claveEsLedger`, nombres y prefijos), sin dejar sus bytes. La base original no cambia.
  - `check-publishable` rechaza esas claves, no solo las tablas, sin enseñar los valores.
  - `check-publishable` también mira los bytes del fichero (una fila borrada sin `VACUUM` sigue dentro) y
    rechaza una base con un `-wal` con cambios: se publica el fichero, no lo que se comprobó.
  - `fetch-data` descarta esas claves de toda descarga, y conserva las locales: antes mandaban las
    descargadas. Solo pasa las dos que recoge la migración 27. Corre con `tsx`, como
    `check-publishable`.
  - `fetch-data` no instala una descarga que traiga tablas (o vistas) del libro mayor: en la historia
    tapaban las del libro mayor adjunto.
  - `fetch-data` no reemplaza ni aparta una historia local con filas en tablas del libro mayor: antes
    se quedaban, sin aviso, solo en la copia con fecha.
  - `db:export-history` no exporta encima de la base viva, del libro mayor ni de una base con sus
    tablas: antes `-- data/ledger.db` reemplazaba el libro mayor. Si falla a medias, no deja
    temporales.
- **Un interruptor que no se pudo guardar ya no se aplica.** Antes, si SQLite rechazaba la escritura,
  la app aplicaba el cambio sin guardar. Ahora se guarda primero y solo después se aplica.

## La política versionada solo se cambia al arrancar (2026-11-03)

Decisión del dueño (`docs/plans/auditoria-22-octubre.md`, «Decisión del dueño»). Apagar
`politica.versionada` desde Ajustes cambiaba la política guardada por las constantes de fábrica,
que pueden ser más laxas, y dejaba las apuestas sin versión de política.

- **Ya no se cambia desde la API ni desde Ajustes.** `PATCH /api/features/politica.versionada`
  responde 403, como `auth.*` y `seguridad.*`. Se cambia en `config/features.json` y al arrancar.
- **Una anulación guardada de antes no cuenta**, ni en el servidor ni en los scripts. No se borra.
- **`doctor` y `auditoria:copia` la dicen como ignorada**, no como si mandara. Se quita con
  `{"on": null}`, lo único que la API acepta para un interruptor de arranque.
- **Al desplegar:** si estaba apagada desde Ajustes, el banco vuelve a la versión de política
  guardada, con sus topes y su freno. Las apuestas de antes no se reescriben. `npm run doctor` lo
  avisa antes; después, quitar la anulación con `{"on": null}`: un código de antes la volvería a
  aplicar.
- **`auditoria:copia` cuenta lo colocado sin versión de política** (banco, estrategias, señales)
  desde que podía llevarla; lo de antes, aparte y como DESCONOCIDO. En una copia de antes del
  despliegue dice lo que aplicaba el servidor de entonces.
- **Anulaciones guardadas ilegibles:** un PATCH ya no las pisa (409), los interruptores siguen
  respondiendo con `config/features.json`, y el doctor lo avisa.
- **E2E «K3», tolerante a medio píxel:** en CI la fila salió en 198 y 198,5 con el mismo commit en
  una máquina, y en 198 en otra. El defecto que vigila empujaba 45 px, y lo sigue viendo.
- **Un nombre heredado de `Object.prototype` ya no pasa por interruptor** (`constructor`,
  `__proto__`): 404, sin guardar nada. Antes guardaba la clave y respondía 500.
- **CI, en verde otra vez.** Fallaba desde el 29 de octubre con el mismo árbol que pasó el 27: la
  Node 22 nueva trae un SQLite que escribe `1 − 0,58` exacto (0.42000000000000004) en
  `json_array`. La prueba comparaba el texto de una versión de SQLite; ahora, con tolerancia. Y si
  un test falla, CI imprime lo que falló al final del registro.

## Seguimiento de la auditoría del 22 de octubre · referencia, push, 1X2 e interruptores en los scripts (2026-10-29)

Lo que dejaron las revisiones del 27 de octubre como pendiente (`docs/plans/auditoria-22-octubre.md`,
«Seguimiento»). Cada punto con su prueba que falla antes.

- **La referencia afilada compara con Pinnacle en su misma línea.**
  - Con Pinnacle en 44,5 y otras casas en 47,5, Destacados enseñaba ±13,4 pp que eran solo la
    línea. Ahora no hay referencia (DESCONOCIDA) mientras ninguna otra casa cotice esa línea.
  - Un 1X2 sin el empate guardado tampoco da referencia.
- **El margen de una surebet con push.**
  - En líneas enteras y de cuarto se dice el margen garantizado: ±3 a 2,10 es «4,8 %, 0,0 % si hay
    push».
  - En un h2h de la UFC, la NFL o el béisbol, el empate devuelve las dos patas.
- **Un 1X2 sin el empate guardado no es una surebet.** El distintivo del comparador de líneas usa
  ahora la misma regla que Destacados, y la fila dice la surebet que hay, con sus líneas y lo
  garantizado.
- **Los interruptores apagados desde Ajustes valen también en los scripts.**
  - `npm run paper` colocaba apuestas con la política guardada y el laboratorio de estrategias
    aunque estuvieran apagados. `doctor` y los informes de `jobs` tampoco los veían.
  - Esos interruptores y los ajustes del usuario se guardan ahora en el libro mayor (migración
    27): una historia nueva (`fetch-data --force`) ya no los borra. Restaurar un libro mayor de
    antes de la migración tampoco.
- **Con el laboratorio de estrategias apagado, lo pendiente se sigue liquidando.**
- **Líneas, legible:** la introducción ya no llama surebet a cualquier margen negativo, la línea de
  la surebet tiene contraste de texto, y la tabla escribe las líneas en el idioma («−3,5», «45,5»).
- **Detalles de formato en Líneas y Destacados:**
  - los porcentajes negativos llevan el signo menos («−4,8 %»), en toda la interfaz;
  - en inglés, los porcentajes de las surebets van pegados («9.1%»);
  - la nota del comparador y la etiqueta del mercado salen en el idioma de la interfaz;
  - «1 casa» / «1 book», y «Pinnacle»; las casas con mayúscula también en Líneas;
  - los informes y la línea temporal del partido escriben los porcentajes negativos con «−».

## Auditoría del 22 de octubre · freno en la auditoría de copias, surebets de hándicap y fallos de cuotas (2026-10-27)

Lo que encontró la revisión de `0655c8c`: `docs/plans/auditoria-22-octubre.md`. Cada punto con su
prueba que falla antes.

- **El informe de `auditoria:copia` dice el freno que de verdad se aplica.** Antes listaba como
  frenadas, con 48 h, todas las competiciones con algo vencido, aunque la política de la copia no
  tuviera el freno, y algunas sin motivo. Ahora dice la política y el umbral efectivos, y separa
  las restricciones activas (con motivo), los avisos (frenaría si se encendiera) y lo que no tiene
  prueba suficiente. No cambia ninguna política.
- **Una surebet de hándicap pide líneas de signo contrario.** A −3,5 y B −3,5 salía como surebet
  del 4,8 % y las dos pierden si A gana por uno. Ahora la cobertura depende del mercado:
  - hándicap: −h con +h;
  - total: Over y Under con el mismo umbral;
  - sin línea: todas las selecciones;
  - cualquier otro: ninguna.
  Cada pata lleva su línea con signo, en la API y en Destacados.
- **Los fallos de cuotas no se pierden:**
  - una respuesta que no es JSON, de las cuotas o de `/sports`, cuenta como fallida, aunque el
    refresco caiga a la demostración (antes: «ninguna petición a la API»);
  - si el refresco lanza, la ejecución guarda el error con lo recogido hasta entonces (antes,
    `metrics = NULL`).
- **Revisiones:**
  - la auditoría lee las anulaciones de Ajustes, como el servidor;
  - `/sports` con algo que no es una lista es un fallo y no va a la caché;
  - cada competición del freno lleva sus horas.

## Auditoría del 17 de octubre · copias, pre-partido, liquidación, ingesta y cobertura (2026-10-20)

Hallazgos, causas, lo que falta confirmar en la copia del 12 de octubre y las acciones que
necesitan aprobación: `docs/plans/auditoria-17-octubre.md`. Se comprueba sobre una copia, sin
tocarla, con `npm run auditoria:copia`.

- **1 · Copias.** Nuevo `npm run copia:consolidar`: de una carpeta con `-wal` a copias autónomas,
  contando lo que se perdería restaurando solo el fichero principal. Cada `npm run backup`
  restaura su copia de prueba y compara, tabla a tabla, con un manifiesto independiente del orden.
  Nuevo `restore -- --verificar`. El doctor enseña el último simulacro.
- **2 · Pre-partido con instantes, no con texto** (migración 23):
  - Ningún registro, instantánea, final ni apuesta se escribe en o después del inicio.
  - La evaluación y los track records no cuentan las filas tardías que ya había. Siguen en el
    libro mayor y el archivo las marca.
- **3 · Liquidación y frescura:**
  - Se retira la cancelación automática a los 14 días: una apuesta sin resultado sigue pendiente.
  - Nuevo `monitoring/vencidas.ts`: lo vencido por competición y causa, en el doctor.
  - Freno por competición: no se apuesta donde hay partidos jugados que la fuente no tiene.
  - La temporada en curso de TML se vuelve a pedir en cada ingesta.
- **4 · TML validado fila a fila** (migración 24, `ingest_anomalias`):
  - la fila cortada de `2025.csv:2945` entra sin estadísticas;
  - 8 partidos repetidos con otro número y 2 con estadísticas distintas entran una vez;
  - todo queda apuntado con fichero, línea y número de partido.
- **5 · Cuotas observables** (migración 25, `ingestion_runs.metrics`):
  - cada ejecución dice qué pidió, qué llegó, qué cambió y qué guardó;
  - `rows_added` = snapshots guardados;
  - un fallo al guardar es un error.
- **6 · UFC:** las peleas sin id dicen por qué (migración 26, `sin_ficha`). La NFL sin empate es
  a propósito.
- **Revisiones (data-guardian y quant):**
  - `restore --verificar` ya no toca la copia que comprueba.
  - Las salidas con libros mayores van fuera del repositorio.
  - Las temporadas vivas se comprueban antes de vaciar el tenis.
  - Una copia que no pasa el simulacro se aparta y el doctor lo da como error.
  - El freno pide dos días de pruebas, mira la NFL por liga, vale para todas las estrategias y es
    `abstencion.archivoAtrasadoHoras` en la política.
  - «¿Acertó?» y la confianza del sistema tampoco cuentan filas tardías.
  - El doctor da error si lo vencido se come el tope de exposición.
  - Quedan para el dueño: cómo liquidar lo que la fuente no traerá (F1), y si los límites de
    pérdida cuentan por fecha de liquidación o del partido (F2).
  - Segunda pasada:
    - una descarga rota ya no pisa la copia buena;
    - un fallo a mitad de temporada deshace su transacción;
    - `restore` pide `--confirmar`;
    - el freno empieza con la versión de política que lo dice.
  - Tercera pasada:
    - una descarga que ni se deja leer tampoco pisa la copia;
    - el preflight ya no guarda la temporada en curso sin comprobarla, que se saltaba la parada;
    - un circuito que falla a medias se vacía antes de la reserva, que si no lo duplicaba; si ni
      eso se puede, no se prueba la reserva y el error lo dice (no un «bloqueo de red»);
    - ROLLBACK ya no tapa el error de verdad;
    - los tests no pueden salir a la red por `git clone`.


## Lote N · lo que encontró la revisión en el navegador de L y M (2026-10-19)

Plan, medición y verificación en `docs/plans/fixes-N.md`. Pruebas nuevas en `web/e2e/saltos.spec.ts`,
`movil.spec.ts` e `idioma.spec.ts`.

- **N1 · «Atrás» vuelve al mismo partido en las listas de muchos días.** Volvía a la altura, pero
  los días de encima medían distinto al volver y caía en otro partido (hasta 7.800 px). NHL con
  datos de verdad: 24 de 24 en su sitio a 390 px, y 13 de 13 a 1280.
- **N2 · «¿Acertó?» ya no hace saltar la carga siguiente.** Tocarlo lo deja abierto solo en esa
  visita. Abierto a propósito, reserva su alto mientras llegan los resultados. La carga siguiente
  saltaba 0,87–0,96. Ahora salta 0,02 como mucho, salvo la primera visita tras tocarlo (0,07 en
  Destacados).
- **N3 · Fútbol, baloncesto y béisbol ya no dicen «No hay partidos próximos para esta liga»**
  mientras llegan las ligas, ni cuando no hay datos del deporte.
- **N4 · La fila de los contadores no crece al llegar** (36 px en el móvil, 63 a 320).
- **N5 · El formulario de apuesta ya no baja 500 px** si se abre mientras cargan los paneles del
  banco, ni al llegar con un borrador desde «Mi selección».
- **N6 · A 359 px sale un solo veredicto.**
- **N7 · «ganó» recupera su alto y su separación.** Su e2e fallaba en CI desde que entró: allí el
  hinting de la fuente redondea el espacio a 3 px y la separación es de 7 justos, no de 7,3. La
  prueba vigila ahora que no vuelva a los 5 px de antes (> 6,5).
- **N8 · Detalles:**
  - Los esqueletos de Apuestas y Diagnóstico dicen «Cargando…».
  - Si las apuestas no cargan, se dice.
  - En inglés, Diagnóstico ya no dice «añadidas».
- **N9–N13 · Lo que encontró la revisión en el navegador de N:**
  - **N9:** en fútbol, baloncesto, béisbol y NFL, la fila de los contadores ya no se encoge y
    vuelve a crecer cuando llega el aviso de la liga. Béisbol, con los datos de verdad: 0,027 →
    0,001.
  - **N10:** «atrás» desde el glosario devuelve Confianza a su sitio aunque las secciones de
    encima lleguen tarde. Antes la dejaba 1.500 px más abajo.
  - **N11:** la primera vez, sin partidos hoy, «¿Acertó?» ya no es una tarjeta vacía de 324 px.
  - **N12:** «No hay partidos próximos para esta liga» ya no sale junto a un error de carga, ni en
    la NFL sin datos.
  - **N13:** «@» vuelve a quedar a 4 px del visitante.
- **N14–N17 · Lo que encontró la revisión en el navegador de N9–N13:**
  - **N14:** de 280 a 316 px, el nombre de la app ya no baja de línea cuando llegan la campana y
    la píldora de estado: su sitio se guarda mientras llegan. La cabecera crecía 8–10 px (CLS
    0,047), y 2 desde 320.
  - **N15:** al volver a Confianza, el enlace que se tocó está en su sitio desde el principio,
    aunque lo de encima tarde. Antes se veía otra sección 4 s y luego la página saltaba 1.000 px.
    Y salir en esos segundos ya no estropea la vuelta siguiente.
  - **N16:** un error al cargar una liga ya no se queda al pasar a otra.
  - **N17:** en fútbol con el historial viejo, el aviso ya no baja la lista 209 px al llegar: sale
    en «Detalles», una vez, como en los demás deportes (0,132 → 0,002). Y la lista ya no sube 1 px
    cuando llegan las ligas.

## Lote M · pantallas estrechas: nada se sale ni se parte por la mitad (2026-10-19)

Plan y verificación en `docs/plans/fixes-M.md`. Pruebas nuevas en `web/e2e/movil.spec.ts`.

- **M1 · Tocar «¿Acertó?» ya no pliega el panel.** Con un perfil nuevo, el panel se cerraba entero
  en vez de enseñar los resultados.
- **M2 · La ficha «Posible value» cabe en su tarjeta** a 360, 320 y 280 px. Antes acababa hasta
  51 px fuera de la pantalla.
- **M3 · Los nombres largos se parten entre palabras.** «Wolverhampton» salía en dos líneas a
  360 px y en tres a 320. Por debajo de 360 px, el veredicto va debajo del nombre.

## Lote L · en el móvil nada salta al cargar, y «atrás» vuelve donde se estaba (2026-10-19)

Plan, medición y verificación en `docs/plans/fixes-L.md`. Pruebas nuevas en
`web/e2e/saltos.spec.ts`, `web/e2e/movil.spec.ts` y `web/src/lib/desplazamiento.test.ts`.
Saltos de diseño (CLS) de quien vuelve, con la red y la CPU de un móvil: Tenis 0,55 → 0,03,
Diagnóstico 0,32 → 0,00, Destacados 0,28 → 0,00, Apuestas 0,20 → 0,00, NFL 0,15 → 0,00, NHL
0,08 → 0,00, y Baloncesto, Béisbol y Fútbol 0,02–0,03 → 0,01 como mucho.

- **L1 · Ya no dice «No hay datos» mientras cargan las ligas.** En fútbol, baloncesto, béisbol y
  NFL salía en cada carga, aunque los datos estaban de camino.
- **L2 · «Detalles» no baja de línea** cuando llegan los contadores de la cabecera.
- **L3 · Tenis, NFL y NHL ya no saltan cuando llegan los partidos.** Lo de debajo de las listas
  espera, con el esqueleto en su sitio; en Tenis, las listas lo empujaban más de 500 px. La NHL ya
  no dice que falta la clave de cuotas antes de saberlo.
- **L4 · Destacados:** el esqueleto en lugar de «Cargando partidos…», y «Mi selección» ya no se
  va de la pantalla cuando llega la lista.
- **L5 · Apuestas:** los dos paneles del banco y el historial salen a la vez; antes, los paneles
  llegaban encima y lo empujaban todo.
- **L6 · Diagnóstico:** las secciones esperan a sus seis comprobaciones en vez de crecer una a
  una.
- **L7 · «Atrás» vuelve a la altura a la que se dejó la lista.** Volvía casi arriba, porque cuando
  el navegador lo intentaba la lista aún no había cargado. Ahora se reintenta hasta que hay sitio,
  y se deja de intentar en cuanto la persona toca, desplaza o teclea.

## Lote K · la app en el móvil: que se vea bien y que responda (2026-10-17)

Plan, auditoría a 390 y 360 px y verificación en `docs/plans/fixes-K.md`. Pruebas nuevas en
`web/e2e/movil.spec.ts` (a 390 px con pantalla táctil) y `web/src/lib/precarga.test.ts`.

- **K1 · La hoja «Deportes» ya no se cierra sola.** Abierta justo después de entrar en fútbol, se
  cerraba cuando la página añadía la liga a la dirección. Ahora solo se cierra al navegar o al
  elegir.
- **K2 · Al entrar en un deporte se ve el deporte.** En el móvil, «Hoy» enseña tres partidos y
  «Ver los N partidos». Antes eran siete, en una caja con su propio desplazamiento, y llenaban la
  primera pantalla de cada pestaña. En el escritorio no cambia.
- **K3 · «Hoy» ya no empuja la página** 45 px cuando llegan los resultados.
- **K4 · Las tablas de partidos se leen en el teléfono.** «Lo que el modelo ve más probable» y «Los
  partidos» pasan a lista por debajo de 640 px, con la probabilidad del modelo a la vista; antes
  quedaba en el borde, con el resto fuera. Lo que se desplaza de lado (clasificaciones, la fila de
  deportes) se difumina por donde hay más.
- **K5 · Cambiar de deporte no espera.** Las pestañas se precargan con la app ociosa, salvo con
  «ahorro de datos». Sin red, un deporte que no se había abierto se abre igual; antes la app
  acababa en la pantalla «No internet» del navegador. Mientras carga una pantalla se ve su
  esqueleto, no «Cargando…».
- **K6 · Tocar se nota:** lo que se pulsa se atenúa mientras el dedo está encima.
- **K7 · La hoja y la barra con movimiento.** La hoja sube desde abajo, en 4 columnas con
  iconos de 44 px, y se cierra deslizándola. La pestaña activa lleva una píldora, y tocarla otra
  vez vuelve arriba. Con movimiento reducido, sin animaciones.
- **K8 · Botones pequeños más fáciles de acertar**: más área de toque invisible en la cabecera (44
  px) y en las tarjetas (24 px como mínimo, sin pisar el control de al lado).
- **K9 · El servidor de los e2e ya no baja resultados de internet.** A los 5 minutos de arrancar
  descargaba los de los seis deportes con archivo propio, y cambiaba los datos debajo de las
  pruebas («NHL sin datos» fallaba según el minuto). `RESULTS_REFRESH_HOURS=0` en
  `scripts/e2e-server.mjs`.
- **K10 · Una pantalla nueva empieza arriba**, no a la altura a la que se dejó la anterior.
- **K12 · Lo que encontró la revisión en el navegador** (`ui-tester`, nada bloqueante):
  - Desplegar «Hoy», plegarlo y recargar ya no deja un hueco de 300 px.
  - El difuminado nunca tapa más de lo que queda por desplazar.
  - Con el foco del teclado se ve el anillo entero, y en el escritorio las tablas conservan el
    suavizado del texto.
  - El fondo de las hojas no se aclara al pulsarlo.
  - Más controles pequeños llegan a 24 px.
  - En inglés, «See all 7 matches».
- **K11 · Los e2e ya no avisan por tus canales de verdad ni gastan tu clave de Anthropic.** El
  servidor de las pruebas heredaba del `.env` Telegram, webhook, correo, push y la clave de
  Anthropic. En una máquina con Telegram configurado, cada pasada mandaba un resumen de
  demostración; con la clave, «Preguntar a los datos» llamaría al modelo. Ahora vacía esas
  variables (lo encontró `data-guardian`).

## Lote J · ninguna web ajena toca la app, y los restos de copias se ven (2026-10-16)

Plan y verificación en `docs/plans/fixes-J.md`.

- **J1 · Otra web ya no puede hacer que tu navegador cambie (ni, sin contraseña, lea) nada de la
  app.** Un POST «simple» (text/plain o sin cuerpo) no pasa por CORS. Sin contraseña, lo normal en
  el portátil, cualquier página que visitaras podía hacer que tu navegador generara informes,
  cambiara ajustes o lanzara cualquier ruta POST sin cuerpo de la API en 127.0.0.1. Con
  contraseña, solo lo frenaba la cookie. Ahora:
  - Los POST, PUT, PATCH y DELETE se niegan (403) si el navegador dice que vienen de otro sitio
    (`Sec-Fetch-Site`) o su `Origin` no es exactamente el de la app. Pasan siempre los orígenes de
    `CORS_ORIGINS`, curl y los scripts.
  - Sin contraseña, la app solo atiende a `localhost`, a una IP o a los nombres de `APP_HOSTS` (por
    ejemplo `APP_HOSTS=mi-mac.local`). Eso cierra el rebinding de DNS.
  - El proxy de Vite ya no cambia el Host hacia la API local, así que el móvil en la misma wifi
    sigue entrando.
- **J2 · El doctor dice si quedan restos de copias cortadas a medias** (`.parcial`, de hace más de
  una hora), con lo que pesan. No son copias y se pueden borrar a mano.
- Pruebas: `server/src/security/origen.test.ts` y `server/src/doctor/checks.test.ts`.

## Lote I · fiabilidad (2026-10-16)

Plan y verificación en `docs/plans/fixes-I.md`.

- **I1 · El doctor ya no muere cuando la base se niega a abrir.** Sin `ledger.db` y con huellas de
  que lo hubo, `npm run doctor` salía con una traza de pila a la primera lectura. Ahora abre la
  base una vez al principio y, si se niega, lo dice en DATOS Y COPIAS («La base no se abre: …»)
  con su remedio en QUÉ HACER (`npm run restore`, `--partir-legado`…). Salta lo que necesita la
  base y no crea nada.
- **I2 · Los tests ya no dejan carpetas en /tmp.** Cada proceso de test borra al salir el DATA_DIR
  temporal que creó; en este contenedor se habían juntado más de 8.000. `CONSERVAR_DATOS_TEST=1`
  lo conserva para mirarlo.
- **I3 · El e2e «tenis punto a punto» no depende de la hora.** Falló el 12 de octubre por la
  mañana. Con el reloj desplazado en el servidor y en el navegador pasó a las 11 horas probadas,
  así que no se toca. Lo que cambia: Playwright guarda la traza de cada test que falla, y CI la
  sube como artefacto (`e2e-trazas`), para que el próximo fallo intermitente traiga su causa.
- **I4 · «Cerrar las demás».** En Cuenta → Sesiones abiertas, un botón cierra de una vez todas
  las sesiones menos la tuya. Es lo que hay que hacer tras cambiar una contraseña filtrada: una sesión robada
  que no se use mientras tanto seguía viva hasta cerrarla a mano.
- Pruebas: `server/src/doctor/doctor.e2e.test.ts`, `server/src/doctor/checks.test.ts`,
  `server/src/test/aislamiento.test.ts`, `server/src/auth/puerta.test.ts` y
  `web/e2e/auth.spec.ts`.

## Lote H · copias a prueba de cortes y sesiones que caducan con la entrada (2026-10-12)

Plan y verificación en `docs/plans/fixes-H.md`.

- **H1 · Una copia a medias ya no parece buena.** `npm run backup` y la copia programada escriben
  en un temporal `.parcial`. Después comprueban `integrity_check`, fuerzan a disco y solo
  entonces renombran. Antes se escribía sobre el nombre final: un corte a mitad dejaba un fichero
  que la rotación contaba como copia (y borraba por él una buena) y que `npm run restore`
  ofrecía. Cada escritor usa su propio temporal y publica sin pisar: la copia programada y
  `npm run backup` en el mismo segundo dan dos copias (`-2`). Una base vacía o sin las tablas del
  libro mayor no cuenta como copia.
- **H2 · Cambiar la contraseña echa a quien ya estaba dentro.** Cada sesión guarda una huella del
  usuario, la contraseña y el secreto TOTP si está activo, atada a su propio token (HMAC con la
  cookie como clave). Con la base sola (una copia, S3) no sirve para adivinar la contraseña. Una
  sesión abierta antes de cambiar `APP_PASSWORD`, `APP_USER` o de activar `TOTP_SECRET` ya no
  entra: se revoca al presentarse, y no vuelve aunque se deshaga el cambio. Reiniciar con la
  misma configuración no echa a nadie. Migración 22: columna `sessions.huella`. **Tras actualizar
  hay que entrar una vez**, porque las sesiones de antes no tienen huella. Tras cambiar una
  contraseña filtrada, usa también «Cuenta → Cerrar las demás» (lote I).
- **H3 · Con TOTP, el error no dice si la contraseña era buena.** El login responde «Contraseña o
  código incorrectos» en los dos casos. Basic Auth también: la pista de la cabecera `X-TOTP-Code`
  sale siempre.
- Pruebas: `server/src/auth/puerta.test.ts` (H2, H3) y `server/src/db/backup.test.ts` (H1).

## Arreglo: un clon nuevo ya no se niega a arrancar (2026-10-12)

- **`data/ledger.db.existe` fuera de git.** La marca de que en una máquina hubo un libro mayor
  (lote B) se coló en el commit del lote B. Cada clon nuevo la traía, y `npm run setup`,
  `update-all` y `npm run dev` se negaban a arrancar pidiendo un libro mayor que esa instalación
  nunca tuvo. Ahora va en el `.gitignore` y `server/src/db/marcaEnGit.test.ts` lo vigila. En
  una instalación con libro mayor, un `git pull` borra la marca versionada y la app la vuelve a
  escribir al abrir la base, así que la protección no se pierde. Como `main` la llevaba, el
  trabajo nocturno de datos tampoco podía publicar la release `data-latest`.
- **`data/` solo versiona `data/raw/.gitkeep`** (revisión de `data-guardian`). Era una lista de lo
  que no se sube y se le escapaban restos como `ledger.db.restaurando`, que es una copia entera
  del libro mayor. Ahora es una lista de lo que sí, y el mismo test lo comprueba.
- **El libro mayor no depende solo de la marca.** Sin `ledger.db`, la app tampoco empieza uno vacío
  si quedan otras huellas: su WAL, una restauración a medias o una copia en `data/backups`
  (`server/src/db/libroMayorPerdido.test.ts`).
- **Segunda revisión de `data-guardian`:**
  - Los tests y los servidores de e2e usan la carpeta de copias de su propio `DATA_DIR` y ningún
    bucket. Con el `BACKUP_DIR` de un `.env`, los tests veían las copias reales como huellas
    (161 de 434 fallaban), y la copia programada de los e2e metía libros de demostración entre
    las copias reales. La rotación borraba las más viejas de verdad.
  - Un `ledger.db-wal` sin su `ledger.db` se aparta como `ledger.db-wal.huerfano-<fecha>`, tanto
    con `LEDGER_NUEVO=si` como al restaurar una copia. Antes se borraba, y podía llevar los
    últimos commits.
  - Más huellas: un `tennis.db` sin partir, los restos de una partición o de una restauración, y
    un `ledger.db` de 0 bytes. Una carpeta de copias que no se deja leer también cuenta.
  - `npm run setup` se para si la base no se abre, en vez de acabar en «Listo».
  - Pruebas: `server/src/test/aislamiento.test.ts` y `server/src/db/libroMayorPerdido.test.ts`.
- **Tercera y cuarta revisión de `data-guardian`:**
  - Restaurar una copia encima de un `ledger.db` de 0 bytes perdía su WAL: SQLite borra el WAL
    de una base vacía al abrirla, y la restauración la abría para ver si había otra conexión.
    Ahora el fichero vacío y su WAL se apartan antes de abrir nada (`.vacio-<fecha>` y
    `-wal.huerfano-<fecha>`). Si la restauración falla después, el error dice qué se apartó.
  - Un `tennis.db` sin partir junto a un `history.db` no se parte solo. El aviso proponía
    `LEDGER_NUEVO=si`, que dejaba las apuestas varadas dentro de él. Ahora:
    - Si `tennis.db` es la única huella, el aviso dice que el libro mayor sigue dentro y da
      `npm run db:migrate -- --partir-legado`.
    - Si hay más huellas (una copia, la marca que dejó la app, un WAL), pudo haber un libro mayor
      más nuevo: el aviso ofrece primero `npm run restore`, con la fecha de la copia más nueva, y
      partir `tennis.db` solo como segunda opción.
    - `LEDGER_NUEVO=si` no se acepta con un `tennis.db` al lado.
  - `--partir-legado` es un comando de la app, no un `mv` a mano:
    - Se niega si la base está abierta o si ya hay un `ledger.db` con datos.
    - Aparta `history.db` junto con su `-wal`/`-shm`, y aparta un `ledger.db` vacío junto con su
      WAL.
    - Después parte `tennis.db`.
  - `partirBase` aparta cualquier WAL que encuentre donde van a ir los ficheros nuevos y nunca
    escribe encima de un fichero existente. SQLite aplica un WAL a la base que lleve su nombre,
    venga de donde venga. La revisión lo reprodujo: con el `mv` a mano, el WAL de un libro mayor
    cortado acababa encima del libro recién partido.
  - `npm run doctor` avisa de un `tennis.db` sin partir también cuando ya existe la base partida.
    No aconseja mover nunca el `ledger.db` en uso. Compara los dos ficheros en todas las tablas del
    libro mayor, salvo las de operación (sesiones, errores, ejecuciones):
    - Si `ledger.db` ya tiene todas las filas de `tennis.db`, basta con renombrar `tennis.db`, con
      su `-wal` y su `-shm`.
    - Si `tennis.db` tiene filas que faltan en `ledger.db`, hay dos libros mayores: no se mueve
      nada.
    - Si la comparación no se puede hacer, el resultado es DESCONOCIDO, nunca 0.
  - Más huellas: el WAL de un `tennis.db` (aunque este tenga 0 bytes), y un
    `ledger.db-wal.huerfano-*` con algo dentro. Un WAL de 0 bytes no cuenta: no lleva commits y lo
    deja cualquier lectura. Un `tennis.db` de 0 bytes ya no cuenta como huella y no se parte solo,
    porque abrirlo borraría su WAL.
  - `--partir-legado` no mueve nada si `tennis.db` no es una base íntegra con tablas del libro
    mayor. La comparación del doctor no abre un fichero de 0 bytes.
  - Ningún apartado pisa a otro hecho en el mismo segundo, tampoco `.antes-de-restaurar-*`. La
    revisión reprodujo dos restauraciones seguidas en las que la segunda borraba el libro real que
    había apartado la primera.
  - Comprobado de punta a punta con las reproducciones de la revisión. Pruebas en
    `libroMayorPerdido.test.ts`, `layout.test.ts`, `backup.test.ts` y `doctor/checks.test.ts`.
- Si al hacer `git pull` git dice que `data/ledger.db.existe` tiene cambios locales:
  `git checkout -- data/ledger.db.existe` y repite el pull (no `git stash`). La app la vuelve a
  escribir sola.

## Mantenimiento: grafo del código con graphify (2026-10-12)

- **graphify** (`uv tool install graphifyy`) construye en local un grafo del código, sin modelo
  ni clave de API: `graphify extract . --code-only` y `graphify cluster-only . --no-label`
  (6.079 nodos, 19.543 relaciones, 170 comunidades). Se consulta con `graphify query`,
  `explain` y `path` usando nombres de símbolos, y se mantiene al día con `graphify update .`.
- `graphify-out/` va al `.gitignore`: es salida generada, pesa varios MB y se regenera en
  segundos. Ningún cambio en la app.
- **En cada sesión de Claude Code en la web**, `.claude/hooks/session-start.sh` (registrado en
  `.claude/settings.json`, sin tocar las reglas `deny`) instala las dependencias, instala
  graphify 0.9.86 si falta y construye o pone al día el grafo. Tarda unos 30 s y, si graphify
  falla, la sesión arranca igual. En un ordenador local no hace nada. `CLAUDE.md` dice cuándo usar
  el grafo: antes de leer ficheros sueltos, y `graphify update .` después de editar código.
- **El grafo se pone al día solo.** Después de cada edición de código de Claude (Edit/Write), el hook
  `.claude/hooks/graphify-update.sh` lanza `graphify update .` en segundo plano: vuelve en
  ~10 ms, la actualización (unos 15 s) corre aparte, una sola a la vez, y si llegan más ediciones
  repite al acabar. No se activa para lo que no es código, ni donde no hay graphify o grafo.

## Revisión del 8 de octubre · lote G, lo que encontró la prueba en el navegador (2026-10-10)

Doce defectos que el agente `ui-tester` encontró en la app construida con la base real, tres en
cosas que los lotes D y E daban por arregladas (D2, D5, D8). Cada uno con su prueba, que falla
antes del arreglo (`docs/plans/fixes-G.md`). Ningún parámetro de modelo cambia y no hay
migraciones. Tests: 642 → 687 (517 del servidor + 74 de la web + 96 de punta a punta).
Typecheck, lint, build, `verify:data` (528), `audit` (4500) y Playwright en verde; el doctor, solo
lo esperado aquí (sin `ODDS_API_KEY`) y los avisos de datos atrasados del lote F.

- **G1 · Horizontes pendientes, de verdad.** Un T-6h, T-1h o final que aún no ha llegado dice
  «pendiente»; antes se rellenaba con la última instantánea (D2 solo probaba filas vacías). Cada
  horizonte lleva su `estado` decidido por el servidor, y la ficha y el panel de confianza ya no
  dan por hecho que hay fila (G1b, de la revisión de `quant-reviewer`).
- **G2 · `?torneo=` sobrevive a la recarga** en el tenis. **G3 · Cambiar de liga** en el fútbol
  ya no enseña los partidos de la anterior mientras carga.
- **G4 · Salir desde la lista de sesiones** también vacía la caché de la API, y también una
  sesión que muere fuera de la app (caduca o la revocan desde otro dispositivo); lo que contesta
  después de vaciarla ya no se guarda (G4b, de la revisión de `security-reviewer`).
- **G5 · Un solo formato de número.** `t()` escribe los números en el idioma, el catálogo español
  lleva «41,6 %» y el texto del servidor («Lectura completa», titulares, motivos de confianza)
  sale de `server/src/numeros.ts`: coma, «−» y espacio duro.
- **G6 · Contraste con datos reales.** Campana, filas empezadas de «Hoy» (sin `opacity`),
  contadores, insignias de confianza, escudos de club, botón y error de la pantalla de entrada,
  errores de Ajustes. Los estados de cada tema, retocados para pasar de 4,5:1 sobre su tinte.
  `contrastes()` en los e2e mide lo que axe deja como incompleto.
- **G5b · Lo que quedaba de G5** (segunda pasada de `ui-tester`): `cifra()` para los números que
  llegan tal cual (filas de comparación, fichas, líneas de una selección) y `numeros.ts` en los
  escenarios de estabilidad, los avisos y el banco de papel.
- **G13 · Contadores sin partidos ya jugados**, con la misma regla que la lista. **G14 · Sin 404**
  de `/api/resultado` en la ficha de un partido por jugar. **G15 · La bandeja** nombra el tipo de
  aviso en vez de enseñar su código.
- **G7 · «Salir» se alcanza** con muchas sesiones (la barra lateral se desplaza). **G8 · «Hoy» a
  390 px** cabe entero.
- **G9 · Sin 404 de simulación** en Equipo y Liga de la NHL. **G10 · Sin 401** en la pantalla de
  entrada, y sin bucle de peticiones cuando un proxy delante contesta 401 (G10b). **G11 · El buscador** atrapa y devuelve el foco. **G12 · `/api/auth/me`** no dice el
  usuario a quien no ha entrado.

## Mantenimiento: agentes del proyecto y CI de secretos (2026-10-09)

- **Agentes del proyecto.** `CLAUDE.md` con las reglas comunes, `.claude/settings.json` con reglas
  `deny` para los comandos que no se ejecutan sin pedirlo y seis agentes en `.claude/agents/`
  (test-runner, security-reviewer, data-guardian, quant-reviewer, ui-tester, fixer). La revisión
  del 8 de octubre, entera, en `docs/plans/fixes-review.md`.
- **gitleaks en la PR.** El job «Secretos» de la PR marcaba como `generic-api-key` la contraseña
  de pruebas del servidor de e2e con la puerta activa (`scripts/e2e-server.mjs`, lote A). Es
  pública a propósito: va a la lista de permitidos de `.gitleaks.toml`, como `clave-de-test-…`.

## Revisión del 8 de octubre · lote E, las pruebas que lo habrían cazado (2026-10-09)

Las pruebas que habrían cazado los defectos de A–D (`docs/plans/fixes-E.md`), cada una pasada
contra el código de antes de su arreglo, donde falla. E1, E5 y E6 ya las tenían los lotes A y B.
Tests: 632 → 642 (505 del servidor + 51 de la web + 86 de punta a punta). Doctor,
`verify:data`, `audit`, typecheck, lint, build y Playwright en verde.

- **E2 · axe de verdad.** Las 19 rutas, los dos temas, 1280 y 390 px y las dos hojas abiertas;
  el contraste cuenta desde `serious` (antes solo `critical`, que el contraste nunca es).
  Destapó contraste insuficiente en tinta tenue, estados, beneficio/pérdida y el ámbar de la
  selección (ahora tokens por tema) y tablas con scroll que el teclado no alcanzaba.
- **E3 · Un 500 de la API ya no pasa** por los e2e: fuera el filtro de «Failed to load resource».
- **E4 · Arranque en frío sin conexión**: la app pinta con lo guardado y lo dice.
- **E7 · Ficha = Destacados**, por HTTP y tras una ingesta.
- **E8 · Ninguna clave cruda** del catálogo ni de la política en ninguna ruta; los nombres de
  los interruptores van como código.
- **E9 · La ingesta de baloncesto y otro proceso**: un lector con su propia conexión nunca ve los
  ratings vacíos (y el control con el patrón de antes, sí).

## Revisión del 8 de octubre · lote D, interfaz (2026-10-09)

Los diecisiete hallazgos de la interfaz, reproducidos con un test que fallaba antes y arreglados
(`docs/plans/fixes-D.md`); ningún parámetro de modelo cambia y no hay migraciones. Tests: 585 →
632 (502 del servidor + 51 de la web + 79 de punta a punta). Doctor, `verify:data`, `audit`,
typecheck, lint, build y Playwright en verde.

- **D1 · Un partido, un número.** La ficha y las pestañas enseñan lo publicado (lo que leen
  Destacados, «¿Acertó?» y el banco de papel) y, aparte, lo que diría el modelo hoy si difiere
  (`prediction/publicada.ts`). La tarjeta de la NFL enseña la final, no la cruda.
- **D2 · Horizontes pendientes.** T-6h o T-1h que aún no han llegado dicen «pendiente».
- **D3 · «Cómo le fue al modelo»** nace plegado y filtrado al deporte de la pestaña.
- **D4 · Política con etiquetas.** Las 19 claves numéricas, en español e inglés.
- **D5 · Números con Intl** (`lib/formato.ts`): coma decimal y espacio duro en español, el banco de
  papel sin una moneda inventada, rangos que no se parten.
- **D6 · Service worker.** El canal en vivo no pasa por él; solo una página HTML buena es el
  armazón; apuestas y búsqueda no se guardan; al salir se vacía la caché de la API; con el
  interruptor apagado se desregistra; lo servido de la caché enciende el banner; sin red en
  frío, la app arranca con lo guardado.
- **D7 · Un asset viejo es un 404**, y un `ErrorBoundary` recarga una vez ante un trozo que falta.
- **D8 · Enlaces profundos.** `?dia=` sobrevive a la carga; una liga que contesta tarde no pisa a
  la elegida; la ficha de partido empieza de cero al cambiar de partido.
- **D9 · CSP con `blob:` en `img-src`** (Mi selección → PNG).
- **D10 · Diálogos accesibles** (`useDialogo`): Escape, foco atrapado y devuelto, fondo quieto;
  los atajos 1–9/0 no actúan con un diálogo abierto.
- **D11 · Ajustes.** El campo de cadencia no se vacía al aplicar, los errores del servidor se
  ven, la cadencia se valida (1 min – 7 días) y el banco personal se puede vaciar.
- **D12 · Una sola píldora, campana y buscador** (la de la disposición que se ve).
- **D13 · Tarjetas de Destacados** con el porqué plegado y «Seguir» como campana.
- **D14 · Pequeños.** Sin estado de cuotas no se culpa a la clave; la tabla de Elo solo con
  equipos activos; errores con `role="alert"`; el anillo de foco sigue la forma; plurales de
  verdad (`{n|uno|varios}`).
- **D15 · Desarrollo en 127.0.0.1** salvo `APP_AUTH=on`, producción o `DEV_LAN=on`.
- **D16 · `secret-scan --staged` lee el índice**, no el disco.
- **D17 · SMTP exige TLS** fuera del 465 (`SMTP_TLS=off` solo para un relé local).

## Revisión del 8 de octubre · lote C, dinero y modelo (2026-10-08)

Los diez hallazgos de dinero y medición, reproducidos con un test que fallaba antes y arreglados
(`docs/plans/fixes-C.md`); ningún parámetro de modelo cambia. Tests: 573 → 585 (492 del servidor
+ 20 + 73); migraciones 20 → 21. Doctor, `verify:data`, `audit`, typecheck, lint, build y
Playwright en verde.

- **C1 · La combinada no se infla.** Entre partidos distintos la ρ de «misma liga y día» pasa a 0
  (la medida es indistinguible de cero; la 0,0047 del libro manual es el extremo prudente para
  dimensionar, no para multiplicar probabilidades) y la corrección nunca sube la conjunta. Dos
  patas del mismo partido siguen siendo incompatibles (solo se combina el ganador).
- **C2 · Nada mezcla líneas.** El consenso por instante (`marketAt`) describe la línea más
  cotizada; las surebets exigen líneas complementarias (misma |línea|) y dicen cuál; el steam
  solo mide dentro de la misma línea.
- **C3 · La ventana del steam se aplica.** Sin ningún punto anterior dentro de los 60 minutos no
  hay steam (antes se medía contra el punto de hace horas).
- **C4 · La deriva compara lo mismo.** `predicciones()` trae `pModelo` (lo que dijo el modelo) y la
  monitorización mide PSI y log loss con ello, que es lo que midió el backtest; `p` sigue siendo
  lo publicado para segmentos y diagramas en vivo.
- **C5 · Estrategias congeladas del todo.** La configuración guarda también los topes de grupo;
  el tope de equipo/jugador nunca baja del tope por partido del banco (la primera apuesta de una
  estrategia con el 4 % ya no se recortaba al 3 %); `strategy_bets.policy_version_id`
  (migración 21).
- **C6 · Simulación de temporada.** Pendiente es «sin resultado emparejado» (mismo par y fecha
  ±1 día), no «fecha futura»: ni se simula lo ya jugado ni se olvida lo aplazado.
- **C7 · Un solo ROI.** `evaluation/roi.ts` (beneficio / arriesgado) para los siete sitios que lo
  calculaban; las dos fórmulas daban hoy lo mismo (una unidad por apuesta) y ya no pueden
  separarse.
- **C8 · CLV honesto.** El cierre exige una observación POSTERIOR a la apuesta; sin ella se queda a
  NULL (banco y estrategias).
- **C9 · Segmentos sin desenlace.** La dimensión «ganó el visitante» (lo que pasó) se sustituye
  por `lado` (el que favoreció el modelo), que se sabe antes del partido.
- **C10 · Tenis por id.** La apuesta resuelve su lado contra los nombres del registro y se liquida
  por `winner_id`; una selección que no es ninguno de los dos se anula, no se pierde.

## Revisión del 8 de octubre · lote B, seguridad de los datos (2026-10-08)

Los seis hallazgos de datos de la revisión, reproducidos con un test que fallaba antes y
arreglados (`docs/plans/fixes-B.md`). Tests: 557 → 573 (480 del servidor + 20 + 73); migraciones
19 → 20. Doctor, `verify:data`, `audit`, typecheck, lint, build y Playwright en verde (el doctor
sigue con sus avisos de entorno).

- **B1 · `restore` y `fetch-data --force`, de verdad con WAL.** Se niegan si otro proceso tiene la
  base abierta (sonda con `locking_mode=EXCLUSIVE`, medida en el test); lo que se aparta se copia
  con `VACUUM INTO` (completo, con lo que estuviera en el WAL); lo nuevo se reconstruye con
  `VACUUM INTO`, pasa `integrity_check`, y los `-wal`/`-shm` del fichero viejo se quitan antes del
  `rename`. El servidor cierra la base al recibir SIGINT/SIGTERM (`apagado.ts`).
- **B2 · `odds_quote_state` al libro mayor.** Apunta a `odds_snapshots` y un `--force` la vaciaba;
  migración 20 la mueve con sus filas.
- **B3 · Lo medido en tu instalación sobrevive al `--force`.** `fb_odds_history`, `fb_news`,
  `fb_lineups`, `latency_samples` y `player_ids` se conservan (como `bets` y los registros); se
  eligió conservar y no mover, y el plan dice por qué.
- **B4 · Sin `ledger.db` no se arranca uno vacío.** La marca `ledger.db.existe` (la escribe la app
  al crearlo y la partición) hace que el servidor se niegue y diga cómo restaurar;
  `LEDGER_NUEVO=si` para empezar de cero a sabiendas.
- **B5 · Pequeños.** El libro mayor abre con `synchronous=FULL`; `BACKUP_HOURS` y
  `RESULTS_REFRESH_HOURS` se acotan a 7 días (por encima de 24,8 días un `setTimeout` dispara en el
  acto); cambiar una cadencia desde Ajustes mientras el trabajo corre ya no deja dos
  temporizadores; la retención de cuotas ancla T-24h/T-6h/T-1h y el cierre en la ÚLTIMA hora de
  inicio del partido; `check-publishable` importa la lista de tablas del libro mayor del servidor
  (le faltaban ocho) y el workflow comprueba el fichero que de verdad exporta; la semilla de la
  imagen es una exportación consistente (`VACUUM INTO` en la etapa de construcción, con el WAL en
  el contexto) y `ledger.db` ya no viaja al contexto.
- **B6 · Métricas y cookie.** Las etiquetas de `/api/metrics` salen del patrón de la ruta
  (`estatico`, `sin-ruta`), no de la URL cruda; una cookie `sp_session` indescifrable ya no es un
  500; `error_log` se acota a 5.000 filas.

## Revisión del 8 de octubre · lote A, bloqueantes (2026-10-08)

Los siete hallazgos bloqueantes de la revisión, reproducidos con un test que fallaba antes de
tocar nada y arreglados (`docs/plans/fixes-A.md`). Tests: 540 → 557 (464 del servidor + 20 + 73).
Doctor, `verify:data`, `audit`, typecheck, lint, build y Playwright en verde (el doctor sigue
avisando de lo que es del entorno: sin clave de cuotas, tenis y béisbol atrasados —lote F—, backend
parado).

- **A1 · La web detrás de la puerta.** En producción `GET /` y los assets devolvían 401 y no había
  forma de llegar a la pantalla de entrada. La ruta comodín de `@fastify/static` (`/*`, solo GET y
  HEAD, nunca `/api/`) queda exenta; la API sigue cerrada (un endpoint desconocido es 401 sin
  credenciales y 404 JSON con ellas, nunca la página). Los e2e corren ahora también con la puerta
  activa: `scripts/e2e-server.mjs` arranca un segundo servidor en el 7391 con `APP_AUTH=on` y
  `web/e2e/auth.spec.ts` entra con la contraseña.
- **A2 · El límite de intentos.** Contaba la primera `X-Forwarded-For` tal cual, que escribe quien
  ataca: rotándola no se bloqueaba nunca. Ahora cuenta `Fly-Client-IP` en producción (la pone
  Fly) y la dirección del socket en el resto; la sesión válida se mira ANTES del bloqueo (el dueño
  entra aunque su dirección esté bloqueada); el Map del limitador poda lo caducado y no pasa de
  10.000 direcciones.
- **A3 · Basic Auth y el segundo factor.** Basic Auth abría con la contraseña sola aunque hubiera
  TOTP; ahora exige el código en `X-TOTP-Code` (`curl -u victor -H 'X-TOTP-Code: 123456'`). Y la API
  podía apagar `auth.totp` y `auth.sesiones`: los interruptores `auth.*` y `seguridad.*` son de
  arranque (`PATCH /api/features/...` → 403, una anulación guardada se ignora, `/api/features` los
  marca `soloArranque` y Ajustes no los enseña).
- **A4 · La imagen.** `tsx` pasa a dependencia del servidor fijada a `4.23.1` (estaba en
  devDependencies con `--omit=dev`, y `npx tsx` la descargaba sin fijar en cada arranque frío, como
  root). El arranque ejecuta `node_modules/.bin/tsx`, cede `/data` a `node` y suelta los
  privilegios con `setpriv` (o `runuser`); el volumen de Fly se monta de root, por eso no basta
  con `USER node`.
- **A5 · La ingesta de baloncesto.** Borraba `bb_games`, `bb_teams` y `bb_team_ratings` ANTES de
  descargar (minutos), y el ciclo pre-partido registraba mientras tanto predicciones con Elo
  inicial en tablas inmutables. `basketball/scripts/actualizar.ts`: todo a memoria primero y, por
  liga, borrar + insertar + recalcular en UNA transacción; si la descarga falla, la base queda como
  estaba. Las tres fuentes (ESPN, hoopR, FiveThirtyEight) se parten en cargar/guardar.
- **A6 · Topes por día y por liga.** El banco de papel y las estrategias los ignoraban (solo
  vivían en el libro manual): seis partidos de la misma liga y tarde se colocaban al 2 % cada uno.
  `staking/cubos.ts`, compartido: cada candidata se recorta contra lo que queda en su día (UTC del
  inicio) y en su liga, contando lo abierto y lo de la misma pasada; los rechazos se cuentan como
  «tope por día» / «tope por liga». La nota de Ajustes dice qué aplica a quién.
- **A7 · La instalación nueva acababa vacía.** `setup` migraba antes de bajar los datos, eso dejaba
  un `history.db` solo con esquema, y `fetch-data` lo tomaba por una base. `scripts/datos-estado.mjs`
  (`hayHistoria`, por filas); `fetch-data` respeta `DATA_DIR`, aparta una base sin filas como
  `history.db.sin-filas-<fecha>` y descarga; `setup` decide por filas y, si la descarga falla, dice
  por qué y pregunta antes de construir con `update-all --skip-odds`. La release `data-latest`
  sigue sin existir (la crea el cron de `main`); queda por comprobar tras su primera ejecución.

## UFC publicada (2026-10-08)

La UFC no pasó la prueba en la etapa A (el Elo de luchador no ganaba a «el de mejor récord»). Un
segundo intento, **escrito y subido antes de calcular** (`docs/plans/ufc-combinado.md`), sí la pasa,
y la UFC es el séptimo deporte. Tests: 524 → 540 (449 del servidor + 20 + 71); migraciones: 17 → 19;
`verify:data` 521 → 528 comprobaciones; auditoría 4.659 → 4.952; bundle principal 442 → 449 kB,
inglés 109 → 115 kB.

- **El modelo**: una logística simétrica, walk-forward por año, con el Elo, el récord, la edad, el
  alcance y la experiencia en la UFC; elegida entre dos candidatos fijados de antemano solo con el
  entrenamiento. Todo lo puntuable (7.799 peleas): 0,6802 → **0,6662**, gana a las cuatro
  referencias con el intervalo bajo cero (a «mejor récord», −0,0168 [−0,0211, −0,0124]); 2025:
  **0,6454**, −0,0271 [−0,0435, −0,0110]. Barajar las fichas entre luchadores devuelve 0,6804: la
  ganancia es de la ficha. Dos experimentos en el registro.
- **Publicada como los demás**: pestaña `/ufc`, tarjeta de pelea con lo que aporta cada rasgo, ficha
  de luchador (`/luchador/:id`) con la historia de su Elo, registro de escritura única
  (`ufc_prediction_log`), banco de papel y estrategias (el empate devuelve, el «sin resultado»
  anula), Hoy, ¿Acertó? con reconstrucción, Destacados, archivo, búsqueda, confianza, doctor y
  auditoría (que comprueba la simetría sobre peleas reales).
- **Sin adivinar**: la cartelera llega con las cuotas (`mma_mixed_martial_arts`) y de ahí solo se
  guardan las peleas de una cartelera de la UFC; los nombres se resuelven por coincidencia exacta;
  el debutante se enseña sin número; A es siempre el de id menor aunque la casa dé la vuelta.
- **Arreglos de paso**: en un deporte de dos resultados, un empate (NFL; UFC) ya no se cuenta como
  acierto ni fallo en la ficha de partido; la tecla 0 lleva a la décima pestaña.

## Puesta en marcha: la clave y la otra copia (2026-10-08)

Lo que falló al instalar la versión con la NHL en otro ordenador, arreglado en la app y no solo
explicado. Tests: 514 → 524 (436 del servidor + 20 + 68).

- **`npm run clave`**: pide la clave de The Odds API sin enseñarla, la limpia (comillas, `export`,
  la línea entera pegada, `\r`), deja **una** línea `ODDS_API_KEY=` en el `.env` de la raíz
  (creándolo desde `.env.example`), la comprueba contra el listado gratuito (no gasta créditos) y
  avisa si la terminal tiene una `ODDS_API_KEY` —distinta o vacía— que gana sobre el `.env`. No
  la acepta como argumento (se quedaría en el historial). `npm run setup`, el doctor, `npm run
  odds`, el arranque del servidor y los avisos de la app apuntan a él.
- **`npm run dev` se para si ya hay otra copia de la app abierta** en su puerto (la reconoce por
  el título de la página o por `/ready`), en vez de irse al 7377 y dejar que la dirección de
  siempre abra la vieja. Da el comando para cerrarla con `-sTCP:LISTEN`: sin ese filtro, `lsof`
  lista también al navegador conectado y `xargs kill` lo cerraba. `-- --junto` arranca las dos.
- El título, la descripción y el manifiesto de la web nombran la NHL; el glosario dice «seis
  deportes».

## NHL y UFC (2026-10-08)

Petición: añadir la NHL y la UFC. Con la regla de la Fase 8 por delante —un deporte no se publica
sin la misma evidencia que los demás—. Plan y resultados en `docs/plans/nhl-ufc.md`. Tests: 488 →
514 (426 del servidor + 20 + 68); migraciones: 13 → 17; bundle principal 437 → 442 kB, inglés 105
→ 109 kB.

- **NHL, publicada (sexto deporte).** Historia real desde sportsdataverse en GitHub (21.960 partidos
  desde la 2009-10; nueve temporadas con marcadores de relleno arregladas con las «team box», solo
  si cruzan todos los partidos). Sobre 20.214 partidos puntuables gana a «siempre el local» (log
  loss 0,6731 frente a 0,6896, Δ −0,0165 [−0,0193, −0,0135]) y a un Elo básico (0,6805, Δ −0,0073
  [−0,0090, −0,0057]). El ajuste de K, campo y vuelta a la media, y los goles de la liga móviles, no
  mejoraron de forma demostrable: registrados como no concluyentes, se quedan los de partida.
  Pestaña propia con próximos del calendario (sin clave) o de The Odds API (`icehockey_nhl`, ganador
  y total), registro de escritura única (`nhl_prediction_log`), Hoy, ¿Acertó? (también
  reconstruido), Destacados, banco de papel y estrategias, confianza, archivo, búsqueda, doctor,
  auditoría, `update-results` y `update-all`. Sin post-proceso ni mezcla con el mercado (no hay
  cuotas históricas), sin simulación de temporada. Ver `docs/NHL.md`.
- **UFC, en sombra.** Ingesta de ufcstats vía Greco1899/scrape_ufc_stats (8.923 peleas), Elo de
  luchador simétrico (el orden de la fuente pone al ganador primero hasta ~2009 y no se usa) y
  backtest contra cuatro referencias con holdout desde 2026. **No pasa**: gana a la moneda, a «más
  peleas» y al Elo básico, pero no queda demostrado que gane a «el de mejor récord» (Δ −0,0028
  [−0,0056, +0,0000]; en 2025, +0,0038). Detrás de `deportes.ufc`, con sus cifras en Diagnóstico. Ver
  `docs/UFC.md`.
- Destacados: la cabecera de la tarjeta ya no se aplasta cuando lleva dos insignias.

## Seguimiento tras la hoja de ruta (2026-10-07)

Lo que las fases dejaron anotado y se arregla sin decisiones nuevas de política. Plan en
`docs/plans/seguimiento.md`. Tests: 467 → 488 (403 del servidor + 20 + 65); migraciones: 12 → 13.

- **El banco de papel mira sus propias pérdidas.** Su corte por pérdida diaria (5 %) y semanal
  (10 %) leía el registro personal (`bets`), vacío en la práctica: el banco de papel no tenía
  límite de pérdida. Ahora sale de sus apuestas liquidadas hoy y desde el lunes, con la misma regla
  que las estrategias (`perdidasRealizadas`). Los umbrales no cambian; solo puede hacer que deje de
  apostar antes.
- **Topes por grupo de correlación en las estrategias.** Aplicaban el tope por partido y el total,
  pero no los de equipo y jugador. Migración 13: `strategy_bets.correlation_groups`, congelada desde
  el alta (el trigger se rehace; las filas existentes quedan intactas, con NULL, y cuentan solo con
  su partido). Límites: el tope por partido de la estrategia y los de equipo y jugador de la
  política vigente, sobre su banco.
- **`npm run audit` en verde (4.453 de 4.453).** La comprobación de la ventana de partidos daba
  un falso positivo desde la línea base: comparaba con la ventana de ahora un refresco hecho con la
  de su hora. La regla exacta (`sobrevivioARefresco` en `freshness.ts`, con test) sigue cazando un
  pruning roto.
- **Toda la interfaz en el catálogo de idiomas.** La Fase 5 había pasado el armazón y las páginas
  nuevas; el resto (las cinco pestañas de deporte, apuestas, confianza, Destacados, ajustes,
  gráficos, avisos del modelo) llega ahora en ocho lotes, con el español idéntico y un recorrido en
  inglés en Playwright. El inglés se carga aparte para no engordar el paquete principal
  (435 kB; 520 kB si fuera dentro). Lo que escribe el servidor sigue en español.
- **CI fijada a `ubuntu-24.04`** en los tres workflows: `ubuntu-latest` pasa a Ubuntu 26 el 19 de
  octubre de 2026. Las acciones siguen en su versión (GitHub ya las corre con Node 24).

## Resumen de la hoja de ruta: antes y después

Línea base: `docs/plans/00-baseline.md` (commit `e40abbf`, 7 de octubre de 2026). Cada fase tiene
su plan en `docs/plans/phase-N.md` y su entrada abajo.

| | Antes | Después |
|---|---|---|
| Tests | 202 (todos del servidor) | **467**: 393 del servidor, 17 unitarios de la web, 57 de Playwright, más la prueba de carga en CI |
| `verify:data` | 494 comprobaciones | 514 |
| Secciones del doctor | 7 | 12 (DATOS Y COPIAS, OPERACIÓN, ANALÍTICA E INTERFAZ, PRODUCTO, SEGURIDAD) |
| Interruptores (`config/features.json`) | no existía | 50 (45 encendidos; las 4 ampliaciones de la Fase 8, apagadas) |
| Migraciones versionadas | ninguna (`CREATE IF NOT EXISTS`) | 12, con `schema_version` y estado por fichero |
| Próximos de fútbol, p95 (base completa, 6 a la vez) | 8.570 ms | 129 ms |
| Lighthouse móvil, Destacados / Fútbol | 59 / 63 | 96 / 94 |
| Desplazamiento de diseño (CLS) | 0,28 | ≤ 0,03 |

**Los modelos no cambian.** Ninguna probabilidad publicada ni ningún parámetro se ha tocado fuera
del registro de experimentos, y ningún experimento ha ganado en el holdout (que sigue cerrado):
`experiments/backtest_metrics.json` es el mismo fichero que en la línea base.

| Backtest | n | Log loss | Brier | ECE | Antes → después |
|---|---|---|---|---|---|
| Tenis | 22.062 | 0,6133 | 0,2132 | 0,64 pp | sin cambios |
| Fútbol | 20.824 | 1,0143 | 0,3037 | 0,78 pp | sin cambios |
| Baloncesto | 85.562 | 0,5919 | 0,2033 | 0,12 pp | sin cambios |
| Béisbol | 14.428 | 0,6756 | 0,2414 | 0,58 pp | sin cambios |
| NFL | 3.781 | 0,6284 | 0,2194 | 0,46 pp | sin cambios |

- **Contra el mercado**: solo la NFL se puede medir con esta base. Sobre 3.780 partidos, el
  mercado de cierre da log loss 0,6114 y el modelo 0,6285: **el mercado es mejor**, y por eso el
  freno de calibración deja la NFL sin apostar. Fútbol y tenis no tienen ninguna cuota histórica
  guardada (sus dos fuentes, football-data.co.uk y tennis-data.co.uk, están bloqueadas por la red
  de este entorno): no hay comparación, y no se inventa.
- **Tenis tras el cambio de fuente**: no hubo cambio. Sackmann sigue en 404, TML congelado desde el
  17 de enero de 2026 y la alternativa bloqueada aquí; el doctor lo avisa ahora en OPERACIÓN.
- **Lo pendiente, para la máquina del propietario** (con red): bajar fútbol y tenis con cuotas y
  medirlos contra el mercado; la temporada 2026 de la MLB; la NHL en sombra; probar el asistente
  de Telegram. `npm run doctor -- --fuentes` dice qué fuentes contestan.

## Fase 9 — Cierre (2026-10-07)

Tests: 464 → 467 (393 del servidor + 17 + 57). Plan en `docs/plans/phase-9.md`.

- **Doctor, sección OPERACIÓN**: trabajos programados (fallo en la última pasada o colgados más
  de 6 h), canales de notificación y envíos fallidos en 24 h, interruptores (inactivos por falta de
  variable y anulaciones huérfanas), frescura de los resultados por deporte según su temporada
  (aviso tras 21 días sin resultados en plena temporada) y `npm run doctor -- --fuentes`, que pide
  algo ligero a cada fuente de datos. La tabla de secciones de `docs/OPERACION.md`, completa.
- En este entorno el doctor pasa a **1 error y 4 avisos**: los dos nuevos son reales (tenis y
  béisbol, meses atrasados en plena temporada).
- **CI de Playwright en verde otra vez**: fallaba desde las capturas de la Fase 5 porque CI baja
  otro build de Chromium que pinta las fuentes un píxel distinto (3 de 57 tests). Las capturas se
  comparan ahora solo con el build con el que se hicieron (`chromium.txt` junto a ellas); con otro,
  el resto del test corre y la comparación se anota como omitida.

## Fase 8 — Ampliaciones, apagadas por defecto (2026-10-07)

Línea base: 442 tests. Después: 464 (390 del servidor + 17 unitarios de la web + 57 de
Playwright). Las cuatro piezas van detrás de interruptores **apagados**; con los valores por
defecto nada cambia (doctor, carga y pantallas iguales). Plan y límites en
`docs/plans/phase-8.md`.

- **NHL en sombra** (`deportes.nhl`): Elo con margen de goles y Poisson ligada al Elo (moneyline con
  prórroga, empate a 60 minutos y total), ingesta de partidos terminados de la API web de la NHL a
  `nhl_games` (migración v12), backtest contra «siempre el local» y un Elo básico con el holdout
  final reservado desde la 2025-26, `GET /api/nhl/sombra` y bloque en Diagnóstico. No entra en
  `SPORT_IDS`: nada se publica. **Sin cifras**: la red de este entorno no alcanza
  `api-web.nhle.com`. Ver `docs/NHL.md`.
- **Props de jugador de la NBA** (`apuestas.propsNba`): evaluados y no construidos; no hay box
  scores gratuitos, legítimos y alcanzables.
- **Asistente por Telegram** (`asistente.telegram`): el asistente determinista por el bot de las
  notificaciones, solo para `TELEGRAM_CHAT_ID` y `TELEGRAM_ASISTENTE_CHATS`, cada minuto.
- **Tenis en vivo punto a punto** (`tenis.enVivo`): «Punto para…» y «Deshacer» con la regla del
  motor (`POST /api/live/avanzar`), y el recuento al saque y el último juego hacia el motor en vivo.
- **Doctor**: líneas para las cuatro (apagadas, encendidas sin lo que necesitan, o en marcha).

## Fase 7 — Rendimiento y experiencia de desarrollo (2026-10-07)

Línea base: 426 tests. Después: 442 (373 del servidor + 14 unitarios de la web + 55 de Playwright)
y la prueba de carga con presupuestos en CI. Ninguna respuesta cambia de contenido. Detalle en
`docs/RENDIMIENTO.md`.

- **Caché de próximos con invalidación por datos** (firma de la tabla de próximos y
  `PRAGMA data_version`, dos minutos como mucho, calentada por el ciclo pre-partido). Base
  completa, p50 / p95 con seis peticiones a la vez: fútbol 3.808 / 8.570 → 64 / 129 ms, baloncesto
  2.347 / 5.216 → 12 / 24, tenis 1.235 / 2.769 → 20 / 37, NFL 1.202 / 2.737 → 21 / 42, béisbol
  613 / 1.370 → 13 / 27.
- **Compresión y ETag**: Brotli/gzip en las respuestas de texto (la lista de fútbol, 1,4 MB →
  147 KB), ETag con 304 en todo `GET /api/*`, assets precomprimidos en la build (bundle principal
  354 → 98 KB).
- **Prueba de carga** (`npm run carga`, `npm run carga:ci`): p95 por endpoint y 50 conexiones SSE,
  con presupuestos en `config/presupuestos.json` que la CI hace cumplir.
- **Lighthouse** (móvil, primera medida): Destacados 59 → 96 y Fútbol 63 → 94; primer pintado 4,0 →
  1,6 s; CLS 0,28 → ≤ 0,03; accesibilidad 92 → 96 (gris apagado del tema claro con contraste ≥ 4,5
  y dos roles ARIA corregidos).
- **Pruebas de propiedades** (fast-check) para quitar el margen, Kelly, `decideStake`, topes por grupo,
  exposición agregada y adelgazamiento de snapshots; **pruebas de mutación** de las reglas de
  abstención: 35 mutantes de código y 14 de umbral, todos detectados.
- **Experiencia de desarrollo**: `web/src/lib/picks.ts`, `teamColors.ts` y `api.ts` partidos por
  debajo de 400 líneas sin cambiar importaciones; `content-visibility` en los días de los
  calendarios; `CONTRIBUTING.md` con el flujo por fases, el protocolo de experimentos y la regla de
  no inventar datos; `GET /api/rendimiento` y bloque de rendimiento en Diagnóstico.

## Fase 6 — Funciones de producto (2026-10-07)

Línea base antes de la fase: 369 tests (319 del servidor + 9 unitarios de la web + 41 de
Playwright). Después: 426 (357 + 14 + 55). Ninguna probabilidad publicada ni parámetro del modelo
cambia; nada toca una fila de las tablas inmutables. Detalle en `docs/PRODUCTO.md`.

- **Laboratorio de estrategias** (Apuestas › Laboratorio): bancos de papel con nombre y su
  configuración (deportes, ventaja mínima, Kelly, topes, cortes por pérdida, capa de confianza,
  freno de calibración), en paralelo sobre las mismas candidatas con cuotas reales que el banco
  principal. `strategies` y `strategy_bets` en el libro mayor con los triggers de `paper_bets`;
  una estrategia no se edita, se archiva. Comparación en banco, ROI, CLV, caída máxima y acierto
  sin comparar filas por debajo de 30 apuestas liquidadas.
- **«¿Qué habría pasado?»**: los backtests de tenis, fútbol y NFL guardan los partidos con cuota
  fuera del holdout (`experiments/estrategias/`) y una estrategia se reproduce día a día con la
  misma `decideEvent`. NFL guardado: 3.780 partidos de 2010 a 2023. Con la política vigente no
  apuesta ninguno (el freno de calibración, medido: el modelo pierde contra el cierre); sin el
  freno, 2.114 apuestas con ROI −4,8 % y el banco en 51,76. CLV DESCONOCIDO con solo cuota de
  cierre. Tenis y fútbol, sin cuotas históricas en la base de este entorno: el fichero se
  escribirá cuando la corrida de referencia las tenga.
- **Bandeja** (`/bandeja`, campana): cada notificación y cada alerta, con o sin canales, con
  leída/no leída, filtros y enlace al partido o al informe.
- **Resumen diario e informe semanal** (`/informes`): a partir de las 7:00 de `APP_TIMEZONE`, y el
  lunes la semana anterior; archivados sin reescritura (`reports`), enviados como `digest_listo` e
  `informe_semanal`, con PDF de texto generado en el servidor sin dependencias.
- **Comparador de líneas** (Apuestas › Líneas): mejor y peor cuota por selección y casa, consenso,
  dispersión, margen y surebets, comparando solo dentro de la línea más cotizada. Solo lectura.
- **Archivo de predicciones** (Confianza › Archivo): los cinco registros con resultado, confianza
  de la última evaluación antes del inicio, CLV de la apuesta o la señal y versión de política;
  búsqueda y filtros en la URL.
- **Operación**: migraciones 10 y 11; ocho interruptores nuevos; trabajos `resumen-diario` e
  `informe-semanal` (también con `npm run jobs -- ejecutar`); sección PRODUCTO en el doctor;
  `decideStake` admite pérdidas explícitas por banco; enlaces de las notificaciones a las rutas
  reales.
- **Hallazgos que no se cambian aquí** (son política, no producto): el banco de papel apuesta al
  consenso, no a la mejor línea como suponía la hoja de ruta; y su corte por pérdida lee el
  registro personal (`bets`) en lugar de sus propias apuestas.

## Fase 5 — Rediseño de la interfaz y sistema visual (2026-10-07)

Línea base antes de la fase: 309 tests (307 + 2 de Playwright). Ninguna probabilidad publicada
cambia. Detalle en `docs/INTERFAZ.md`.

- **Estructura**: `components/ui/index.tsx` (1.924 líneas) partido en ocho ficheros; Destacados,
  las tarjetas y los paneles grandes, en piezas (ningún componente pasa de ~430 líneas). Rutas
  reales con React Router para cada pestaña, liga, partido, equipo, jugador, Ajustes,
  Diagnóstico y Glosario, con los filtros en la query; cada pantalla en su trozo (el bundle
  principal baja de 687 kB a 333 kB). Barra inferior en el móvil (Destacados, Deportes en hoja,
  Apuestas, Confianza). Píldora de estado única (`GET /api/estado`) en lugar de los avisos de
  demo por pestaña. «Cómo le fue al modelo» solo en los deportes y Destacados; el modelo en
  vivo pasa a Confianza; la latencia, a Diagnóstico (con ingestas, `GET /api/errores`,
  trabajos, copias y cuota). Ajustes: política con «antes → después», interruptores
  (`PATCH /api/features/:nombre`), deportes visibles, cadencias (`cadenciaMin`), notificaciones,
  tema, idioma y banco personal (`GET/PUT /api/ajustes`).
- **Tarjetas y páginas**: lo secundario detrás de «¿Por qué?»; insignia de confianza con «Sin
  mercado» neutro aparte (y en la capa de confianza la falta de cuotas es DESCONOCIDO, no
  rebaja la confianza); sin truncados; chips de liga en una fila. Página de partido (deriva
  T-24h → final, cuotas por casa `GET /api/odds/casas/:id`, «¿Acertó?» `GET /api/resultado`),
  de equipo (historia del Elo `GET /api/elo/historia`, balance, forma, rotación, próximos,
  simulación), de liga (clasificación, Elo, simulación y su evolución) y de jugador.
- **Producto**: seguimiento (`/api/watchlist`, sección en Destacados, notificación de línea
  movida solo para lo seguido); «Mi selección» → borrador en Apuestas, texto, JSON, `.ics` y
  PNG (SVG del servidor `POST /api/picks/tarjeta.svg`); registro personal con importación CSV,
  etiquetas, CLV propio, «¿la habría apostado el modelo?», curva de capital y sugerencia Kelly
  (solo sugerencia); búsqueda Ctrl/Cmd+K (`GET /api/buscar`); glosario con tooltips; recorrido
  de primer uso; filtros del móvil en hoja.
- **Visual**: IBM Plex Sans autoalojada; tinta, superficies y rellenos como variables con tema
  claro (sigue al sistema o se fija en Ajustes) y los colores de estado de Tailwind en su tono
  oscuro en claro; gráficos SVG propios con resumen accesible (fiabilidad, ventana de 4 semanas
  con PSI, segmentos, deriva, cuotas por casa, Elo, simulación, curvas de capital); colores de
  club de LaLiga, Serie A, Bundesliga y Ligue 1 y las 30 franquicias NBA; foco visible,
  movimiento reducido, `aria-live`, «Baloncesto» en todas partes; catálogo i18n (español fuente,
  inglés al lado) para el armazón y las páginas nuevas, con `Intl`; sin conexión (service worker
  y aviso «Sin conexión: datos de HH:MM»).
- **Doctor**: sección ANALÍTICA E INTERFAZ (monitorización y deriva, fiabilidad, simulación,
  calendario pendiente, interruptores anulados, seguimiento). `npm run jobs -- ejecutar
  monitorizacion | simulacion-temporada` sin servidor.
- Migración v9 (`interfaz-fase-5`: `watchlist`, `scheduler_jobs.cadence_override`,
  `bets.tags`). Interruptores nuevos: `interfaz.estado`, `interfaz.diagnostico`,
  `interfaz.ajustes`, `interfaz.seguimiento`, `interfaz.busqueda`, `interfaz.temaClaro`,
  `interfaz.idiomas`, `interfaz.sinConexion`, `interfaz.recorrido`, `interfaz.glosario`,
  `apuestas.importacion`, `interfaz.muestras` (galería de capturas, apagada).
- Tests: 309 → **369** (319 del servidor + 9 unitarios de la web + 41 de Playwright: cada ruta a
  1280 y 390 px sin desbordes ni errores, barra inferior, enlaces profundos, búsqueda, recorrido,
  sin conexión, axe en claro y oscuro, capturas de la píldora, insignias y tarjeta).
  `verify:data`, doctor, typecheck, lint y build en verde. Lighthouse no está en el contenedor:
  sin medir (queda para la Fase 7).

## Fase 4 — Modelos y analítica, vía registro de experimentos (2026-10-07)

Línea base antes de la fase: 278 tests, 514 comprobaciones de `verify:data`. Ninguna probabilidad
publicada cambia en esta fase; el holdout final sigue cerrado y cada experimento lo dice.

- **Recalibración como experimento** (`experiments/recalibracion.ts`): el walk-forward devuelve las
  pérdidas por partido (modelo y recalibrado; no van al JSON) y los cinco backtests las registran
  con bootstrap emparejado y `accepted: false` (rechazado si mejora en validación, porque la
  promoción exige el holdout; no concluyente si no). Mínimo 1.000 pares.
- **Ensembles sombra en NBA, MLB y NFL**: los backtests añaden al flujo los mismos componentes que
  la ficha (NBA «Modelo completo (crudo)» y «Modelo sin descanso», nuevos también en vivo; MLB con y
  sin abridores; NFL con y sin QB) y entrenan, guardan y registran su ensemble como el tenis y el
  fútbol. El motivo de cada ensemble cita el holdout cerrado.
- **Diagramas de fiabilidad** (`evaluation/reliability.ts`, `experiments/reliability.json`, escrito
  por `informeComun`): cubetas con recuento, backtest y vivo sin mezclar.
  `GET /api/evaluation/reliability`.
- **Acierto por segmento**: cuatro segmentos genéricos en el walk-forward (favorito, banda, mes, día)
  y, en vivo, `evaluation/segmentos.ts` con acierto/Brier/log loss y CLV/ROI de papel por liga,
  favorito, resultado o lado, banda, mes y día; celdas publicadas solo con ≥ 100 predicciones o
  ≥ 30 apuestas. `GET /api/evaluation/segmentos`.
- **Monitorización** (`monitoring/series.ts`, tabla `monitoring_series`): log loss y Brier en ventana
  de 28 días, PSI contra el backtest, alerta `deriva` (PSI > 0,25 o > 2 errores típicos, nunca con
  < 100 predicciones); trabajo diario `monitorizacion`. `GET /api/monitoring`.
- **Simulación de temporada** (`simulation/`): calendario pendiente en `remaining_fixtures` desde
  openfootball (lo no jugado), nflverse (temporada entera; conferencia y división de `teams.csv` a
  `naf_teams`) y MLB Stats API (`Preview`), con reconstrucción de la doble vuelta en fútbol
  («calendario reconstruido»); Monte Carlo de 10.000 corridas con semilla fija (`rng.ts`) y las
  probabilidades del núcleo de cada deporte; reglas por liga en `config/simulation.json`; caché por
  día en `simulation_runs`; trabajo diario `simulacion-temporada`. Etiquetado «simulación, no
  predicción publicada». `GET /api/simulation/season/:sport/:league`. Test con liga sintética < 5 s.
- **Cuadro de tenis** (`simulation/torneo.ts`): `simularCuadro` probado con un cuadro sintético; sin
  fuente de cuadros la API devuelve `cuadroDisponible: false` con el motivo y los siguientes
  partidos. `GET /api/simulation/torneo`.
- **Combinadas con correlación** (`picks/parlay.ts`): conjunta de «Mi selección» con la corrección
  por pares sobre los grupos medidos; mismo partido = incompatible. `POST /api/picks/parlay`;
  Destacados enseña conjunta, independiente y vínculos.
- **Inteligencia de mercado** (`odds/intel.ts`): steam moves, surebets y referencia Pinnacle sobre
  los snapshots, etiquetado como aproximación. `GET /api/odds/intel`; panel en Destacados.
- **Qué pasaría si**: `queSi` en la evaluación servida y deslizadores en la ficha (misma curva
  logística que la capa de confianza; nunca se registra). La decisión BET/NO BET lee `minEdge` de
  la política versionada.
- Migración v8 (`analitica-fase-4`: `monitoring_series`, `remaining_fixtures`, `simulation_runs`,
  `naf_teams.conference/division`). Interruptores nuevos: `analitica.fiabilidad`,
  `analitica.segmentos`, `analitica.monitorizacion`, `simulacion.temporada`, `simulacion.torneo`,
  `picks.combinadasCorrelacion`, `mercado.inteligencia`, `confianza.queSi`.
- Docs: `docs/EXPERIMENTOS.md` (sección Fase 4), `docs/API.md` (rutas de analítica),
  `docs/plans/phase-4.md`.
- Tests: 278 → **309** (307 de node:test + 2 de Playwright). `verify:data` 514/514, doctor, typecheck, lint y
  build en verde.

## Fase 3 — Backend, API y observabilidad (2026-10-07)

Línea base antes de la fase: 260 tests, 514 comprobaciones de `verify:data`.

- **Un solo camino para predecir en una repetición** (`evaluation/replay.ts`): el backtest de fútbol
  y la reconstrucción de «¿Acertó?» usan la misma función; test de equivalencia (fútbol y NFL).
- **Salud y preparación**: `GET /health` (alias de `/healthz`) y `GET /ready` (migraciones al día y
  registro de trabajos en marcha; 503 si no), sin contraseña. Logs pino con `reqId`, `LOG_LEVEL` y
  redacción de autorización y cookies. `GET /api/metrics` en texto de Prometheus
  (`observability/metrics.ts`).
- **OpenAPI y contrato**: `@fastify/swagger` genera la especificación de todas las rutas;
  Swagger UI en `/docs` (detrás de la contraseña) y `/openapi.json`. Esquemas de respuesta en las
  rutas operativas y `api/contract.test.ts` (toda ruta en la especificación; toda respuesta cumple
  su esquema). El test cazó un fallo real: `/api/datos/estado` e `/api/ingestion-runs` estaban
  registradas bajo `/api/api/…` desde la Fase 2; corregido.
- **Exportaciones**: `GET /api/export/:dataset` y `npm run export` (predicciones, apuestas, papel,
  snapshots, benchmark) en CSV (RFC 4180) o JSON con filtros de fecha y deporte.
- **Política versionada** (`policy_versions`, append-only): la v1 son las constantes del código;
  `nuevaVersion` valida y encadena; `paper_bets` y `edge_signals` ganan `policy_version_id`
  (congelada); el banco, la capa de confianza y los topes leen la vigente. `GET/POST /api/policy`,
  `npm run policy -- show|set`.
- **Notificaciones** (`notifications/`): Telegram, webhook (Discord/Slack), correo SMTP y Web Push
  (VAPID, service worker, suscripción desde Cuenta → Notificaciones, «probar» por canal).
  Eventos: valor, línea movida, papel apostada/liquidada, trabajo fallido, deriva. Cada intento en
  `notification_log`. `npm run vapid:generar`.
- **Registro de trabajos** (`scheduler/registry.ts`, `scheduler_jobs`): puntuar en vivo,
  pre-partido, copia, resultados, clima, bullpen y cierre pasan por el registro con cadencia,
  última ejecución, duración, estado e interruptor; `GET /api/scheduler`, `PATCH …/:nombre`,
  `POST …/:nombre/ejecutar`, `npm run jobs`. Sin temporizadores sueltos en `index.ts`.
- **Estudios, ayuda y puesta en marcha**: `npm run study -- <nombre>` (`--list`; los `study:*`
  siguen como alias), `scripts/registry.mjs` + `npm run help` (test: cada script tiene línea),
  `npm run setup` (asistente), `docker-compose.yml`.
- **Documentación partida**: README de 4.011 líneas → 117 (qué es, empezar, diez comandos,
  índice) y `docs/` por tema: ARQUITECTURA (con el árbol generado por `scripts/estructura.mjs`),
  FUENTES, CUOTAS, DINERO_Y_RIESGO, EXPERIMENTOS, OPERACION, NOTIFICACIONES, API. Nada se borró.
- **CI**: `ci.yml` (secretos, lint, tipos, tests, build, `verify:data` sobre la release si
  existe, Playwright) y `nightly.yml` (backtests + `scripts/regresion-backtests.mjs` con
  `experiments/tolerancias.json`). Humo de Playwright (`web/e2e/smoke.spec.ts`,
  `scripts/e2e-server.mjs`): abre, cinco pestañas, API.
- Migración v7 (`operacion-fase-3`). Interruptores nuevos: `observabilidad.metricas`, `api.docs`,
  `operacion.registroTrabajos`, `notificaciones.canales`, `politica.versionada`.
- Tests: 260 → **278** (+2 de Playwright). `verify:data` 514/514, typecheck, lint y build en verde.

## Fase 2 — Base de datos y pipeline de datos (2026-10-07)

Línea base antes de la fase: 222 tests, 494 comprobaciones de `verify:data`.

**2A Almacenamiento**

- **Dos ficheros**: `history.db` (principal) + `ledger.db` (adjunto como `ledger`). Qué tabla va a
  cuál está en una sola lista (`server/src/db/tables.ts`); `ledgerize()` pone el prefijo a los
  `CREATE` del libro mayor sin tocar los esquemas. La base antigua se **parte al arrancar** con
  dos `VACUUM INTO` y `DROP` (ninguna fila se transforma; el original queda como
  `tennis.db.pre-split-<fecha>`). `DB_LAYOUT=single` mantiene el fichero único.
- **Migraciones numeradas** (`MIGRACIONES`, v1–v5) con `schema_version` en cada fichero; una
  fallida se deshace entera y el servidor no arranca hasta `npm run db:migrate -- --reintentar`.
- **PRAGMAs** (WAL, `synchronous=NORMAL`, `foreign_keys`, `busy_timeout`) e **índices** para las
  consultas calientes, con `EXPLAIN QUERY PLAN` en test y en `verify:data` (`npm run db:explain`).
- **Copias del libro mayor**: `npm run backup` / `npm run restore`, programadas en el servidor
  (`BACKUP_HOURS`, 24 por defecto), rotación de 14, subida S3 compatible con SigV4 propio (sin
  SDK), `integrity_check` antes de dar la copia por buena. `fly.toml`: instantáneas del volumen.
- **Retención de snapshots** (`npm run odds:retention -- --dias N [--confirmar]`): manual,
  exporta a `data/archive/*.jsonl.gz` antes de borrar, conserva apertura/T-24h/T-6h/T-1h/cierre
  por casa y selección, trigger recreado en la misma transacción.
- **`ingestion_runs`** (`conRegistro`): refrescos de cuotas por deporte, los cinco `update-data`,
  `update-results`, copias y retención. `GET /api/ingestion-runs`, `GET /api/datos/estado`.
- **Publicación**: el workflow nocturno publica `history.db.gz` desde `npm run db:export-history`;
  `check-publishable` falla si hay tablas del libro mayor; `fetch-data` exige partir antes;
  Docker lleva `history.db` como semilla y nunca `ledger.db`.
- **Doctor**: sección DATOS Y COPIAS (ficheros, migraciones, frescura de la copia, retención,
  última ingesta por fuente, ejecuciones muertas).

**2B Ingesta**

- `update-data:fb` es **incremental**: fuera el `DELETE` por liga (las fuentes ya hacían upsert en
  transacción); `--rebuild` recupera el borrado explícito. Una fuente caída ya no deja la liga vacía.
- **Resultados programados** en el servidor (`ingest/scheduler.ts`): cada `RESULTS_REFRESH_HOURS`
  (6), primera pasada a los 5 min, deporte a deporte en procesos hijo con `--skip-odds`, sin
  solaparse, con `ingestion_runs`.

**2C Fuentes nuevas** (todas con `ingestion_runs`, ninguna toca una probabilidad publicada)

- **Tenis**: `preflightTennisData`; `update-data` comprueba GitHub y tennis-data.co.uk **antes**
  de borrar la base; con ninguna disponible se para con la base intacta y el error registrado.
- **Cuotas de cierre históricas**: `fb_matches` gana `odds_source`, `ps_*` (Pinnacle temprano) y
  `psc_*` (cierre). `backtest:fb` enseña «vs mercado» etiquetado por fuente, la comparación
  contra Pinnacle al cierre con Shin y el **CLV histórico** (`football/clv.ts`). Tenis y NFL
  etiquetan su mercado; `backtest_metrics.json` gana `mercadoFuente`.
- **Clima**: `config/stadiums.json` (32 estadios NFL, 31 parques MLB), `weather/openMeteo.ts`,
  `weather_observations` (libro mayor, inmutable), ciclo cada 30 min en el servidor, en la ficha
  de NFL y MLB. Deliberadamente **no** entra en la predicción (va contra la regla; Fase 4).
- **Bullpen MLB**: `baseball/ingest/bullpen.ts`, `bsb_bullpen`, `npm run bullpen`, cada 12 h en
  el servidor; badge «bullpen cargado» en la ficha.
- **ClubElo**: `football/ingest/clubelo.ts`, `fb_external_elo`, `npm run clubelo`, baseline
  «ClubElo» en el walk-forward de fútbol. Tennis Abstract descartado (solo Elo actual).
- **Lesiones**: evaluadas; sin fuente estable → `DESCONOCIDO` con motivo (docs/BASE_DE_DATOS.md).
- Migración v6 (`fuentes-2c`), `verify:data` audita columnas Pinnacle, tablas nuevas, triggers
  del clima y que cada equipo NFL/MLB tenga estadio.

Interruptores nuevos en `config/features.json`: `datos.backupProgramado`, `datos.resultadosProgramados`,
`fuentes.cuotasHistoricas`, `fuentes.clima`, `fuentes.bullpen`, `fuentes.clubElo`.
Tests: 222 → **260**. `verify:data` 494 → **514**/514, typecheck, lint y build en verde.

## Fase 1 — Seguridad e higiene (2026-10-07)

Línea base antes de la fase: 202 tests, 494 comprobaciones de `verify:data`, Node ≥ 22.5.

- **Secretos**: `.env.example` con todas las variables; `scripts/secret-scan.mjs` (hook de
  pre-commit, CI y doctor); `.gitleaks.toml`; `.github/workflows/ci.yml` con gitleaks.
  Hallazgo: un valor con la forma de la clave de The Odds API en un comentario de
  `server/src/envFile.ts` desde `c670743`; sustituido por un marcador. **La clave hay que
  rotarla** (ver `docs/SEGURIDAD.md`).
- **Autenticación**: sesiones por cookie (`HttpOnly; SameSite=Strict; Secure` en producción),
  `POST /api/auth/login|logout`, lista y revocación de sesiones, límite de intentos (5 en 15 min,
  429 con `Retry-After`), TOTP opcional (`TOTP_SECRET`, `npm run totp:secreto`), `APP_AUTH=auto|on|off`.
  Basic Auth se mantiene. Pantalla de entrada y panel «Cuenta» en la web.
- **Asistente**: `ask/validate.ts`, lista cerrada de herramientas con argumentos acotados; test con
  entradas adversarias y test estático de que el SQL no interpola argumentos.
- **Cabeceras y límites**: CSP, nosniff, frame-ancestors, referrer, permissions, HSTS en
  producción; CORS cerrado por defecto (`CORS_ORIGINS`); cuerpo máximo 256 KB
  (`BODY_LIMIT_BYTES`); `error_log` con id de petición y respuestas de error sin pila.
- **Arranque**: `server/src/app.ts` (`buildApp`) separa la construcción de Fastify del `listen`,
  lo que permite probar rutas con `inject`. `config/features.json` y `/api/features`.
- **Node**: `engines.node >= 22.13.0` (desde donde `node:sqlite` no necesita flag).
- **Doctor**: sección SEGURIDAD (puerta, TOTP, sesiones, cabeceras, CORS, `.env` ignorado,
  escáner de secretos, hook, errores en 24 h).
- Tests: 202 → **222** (auth, validación del asistente, cabeceras/CORS/413/error_log, doctor). `verify:data` 494/494, typecheck, lint y build en verde.
