# goiblas-skills

Marketplace personal de Claude Code con dos plugins:

- `goiblas`: skills sueltas para el día a día.
- `factory`: flujo de trabajo por tareas, común a todos los proyectos, que registra eventos en local.

Qué hace cada skill y cómo se instala está en `README.md`.

## Idioma

- Skills, agentes, `README.md` y este archivo se escriben en español.
- Identificadores, código, nombres de archivo y commits de este repo, en inglés. Commits atómicos con conventional commits.
- Lo que generan las skills: código, ramas y commits en inglés. Título y cuerpo de la PR en español.

## Versiones

No pongas `version` en `plugin.json` ni en `marketplace.json`. Sin ella, cada commit cuenta como versión nueva y el auto-update la recoge. Con ella, nadie recibe cambios hasta que la subas a mano.

Por eso `claude plugin validate` va sin `--strict`: ese modo falla por la falta de `version`.

## Skills

- Cada skill vive en `plugins/<plugin>/skills/<nombre>/SKILL.md`. El nombre de la carpeta es su nombre: `<plugin>:<nombre>`.
- En el encabezado YAML:
  - `name` igual a la carpeta.
  - `description` en español: qué hace y qué no hace nunca sin confirmación.
  - `argument-hint` con los argumentos que acepta.
  - `disable-model-invocation: true`: las skills solo se lanzan a mano.
  - `allowed-tools` con patrones concretos, como `Bash(gh pr view *)`. Nunca `Bash(*)` ni comodines amplios. Solo valen hasta el siguiente mensaje del usuario.
- Los archivos de `~/.goiblas-factory/` que la skill lee o escribe a mano necesitan `Read(~/.goiblas-factory/**)` y `Edit(~/.goiblas-factory/**)`.
- Un archivo de apoyo de la skill se lee con `cat "${CLAUDE_SKILL_DIR}/<archivo>"`, y ese comando exacto va en `allowed-tools`. Con Read pide permiso, porque está fuera del proyecto.
- Lo que escribe fuera del repo (push, PR, issues, comentarios) solo pasa después de un punto de control explícito con el usuario. Hay tres excepciones, y su `description` lo dice: lanzar `factory:review`, lanzar `factory:implement` con `--pr` o `--persistent`, y el sí a la lista de `factory:next` ya son el permiso. Vale también para lo que `factory:followup` comenta y crea después, y para las tareas que la cola crea y arregla con lo que falla en su suite completa.

## Agentes

- Cada agente vive en `plugins/<plugin>/agents/<nombre>.md` y lo lanza una skill. Su `description` dice cuál.
- `model: inherit`, porque el modelo lo decide la skill que lo lanza: el de `--model` si se pasa, o el de la sesión.
- `tools` con lo mínimo. Los agentes no tocan git ni escriben en GitHub: eso lo hace la skill.
- `factory:reviewer` contesta si se cumple la tarea, antes de la PR. `factory:pr-reviewer` intenta romperla, con la PR abierta. No mezcles sus trabajos: se pagaría dos veces lo mismo.
- Cómo se comprueba un cambio y qué tests se quedan está en "Verificar" de `agents/builder.md`. En el camino `quick` lo lee la propia sesión. `fixer`, `reviewer`, `pr-reviewer`, `planner` y la skill `review` repiten la regla en una frase: si la cambias, cámbiala en todos, o uno pedirá los tests que otro ha quitado.
- `factory:plan-checker` busca lo que el usuario no sabe: `missing`, `extra` y `choice`. Lo que falta y lo que sobra nunca van en la misma lista. Es el único que compara con el plan, si lo hay, y no mira fallos. Corre una vez por tarea, no en cada turno: por eso no gasta como un mod que lea toda la conversación.
- `scripts/close.mjs` borra carpetas y ramas. Nada con cambios sin commitear o commits sin subir, y con tests sobre repos de git de verdad.
- `scripts/followup.mjs tick` lo ejecuta launchd desde una copia de `scripts/`, sin el resto del plugin: no puede depender de `skills/` ni de paquetes. En el comando que abre Claude va solo el id, nunca texto de la revisión.
- `scripts/next.mjs` abre sesiones de Claude con permiso para fusionar. Cuándo empieza otra lo decide `scripts/lib/queue.mjs`, que es puro y tiene tests. En el comando va solo el número de la tarea, nunca su texto.
- En una cola, los checks lentos enteros van una vez, al final, y no en cada tarea (`skills/next/suite.md`). Una PR se fusiona sin ellos solo si van como `deferred` y `scripts/lib/batches.mjs` encuentra viva la cola que los pasará. Cuándo toca lo decide `suiteDue`, en `scripts/lib/queue.mjs`: también después de acabar la cola, si se fusiona algo que esperaba al usuario.
- La cola solo escribe en una sesión para que siga, con el texto fijo de `nudgeText`. Nunca a una que espera al usuario, ni para contestar o aprobar algo.
- Al móvil avisa la propia sesión, para que el aviso lleve a donde se contesta. La cola solo avisa por las que no pueden (`silent` en `scripts/lib/queue.mjs`), y su texto va en un comando: nunca el título de una tarea.
- Todo lo que se le pide a Herdr está en `scripts/lib/herdr.mjs`. Las sesiones se abren en la app (`herdr-app` y `hc`). `herdr` es otro programa, que no comparte nada con ella: solo se usa para cerrar una sesión que ya corre en él.
- Una tarea que espera al usuario no deja nada levantado: lo para `review.mjs publish`, o `scripts/apps.mjs` si no hay PR. Solo procesos de esa sesión, que se reconocen por las variables que Claude Code pone a sus comandos (`scripts/lib/processes.mjs`), nunca por la carpeta sola: ahí puede haber algo del usuario. Nunca se borran datos ni se fuerza una base de datos.
- El color de una tarea en Herdr sale de `markOf`, en `scripts/lib/queue.mjs`. Solo se cambia el emoji del principio del nombre: el resto es del usuario. Al acabar la cola lo mantiene al día `next.mjs watch`.
- El bloque «Te esperan» es un mod de Herdr, en `plugins/factory/herdr/factory-waiting/`. Solo lee: no escribe en ninguna sesión ni usa la red. Qué enseña está en `list.js`, que es puro y tiene tests. `scripts/lib/herdr-mod.mjs` lo copia a Herdr, y cada cola nueva pone la copia al día.
- Las notificaciones del Mac salen de `scripts/lib/notify.mjs`: con `terminal-notifier`, y con `osascript` si falta o falla. El clic ejecuta un comando de shell, así que en él va solo el id de la terminal, nunca texto de una tarea.
- Varias sesiones comparten la carpeta principal y la base de datos de eventos: lo que cambie algo en ellas usa `scripts/lib/lock.mjs`.
- Los checks de un proyecto se lanzan con `scripts/checks.mjs`, que apunta con qué código han pasado. Sin CI, es lo que permite fusionar: no des por bueno uno que no conste. Su `run` no va en `allowed-tools`, porque ejecuta cualquier comando.
- `/factory:audit-tests` usa para juzgar los tests el mismo criterio que `builder` para los nuevos: lo lee de `agents/builder.md`, no lo copia. `scripts/mutation-report.mjs` rechaza un informe hecho sin `disableBail`: con uno así, casi todos los tests parecerían repetidos.
- En `factory`, solo se fusiona con `scripts/review.mjs`. El criterio está en la skill. Lo que nunca se puede saltar está en `scripts/lib/decision.mjs`, con tests.

## `factory` en Codex

- Las skills se escriben para Claude Code. Cómo se siguen en Codex está solo en `plugins/factory/codex/instructions.md`: no metas excepciones de Codex en cada skill. Si una skill nombra una herramienta nueva de Claude Code, añade ahí su equivalencia.
- Cada skill lleva la línea «Solo en Codex» bajo el título y un `agents/openai.yaml` con `allow_implicit_invocation: false`: Codex ignora `disable-model-invocation`. Un test lo comprueba.
- `.codex-plugin/plugin.json` apunta a `codex/hooks.json`, porque Codex rechaza entero un archivo de hooks con `modules`. Su `description` es la misma que la de `.claude-plugin/plugin.json`.
- Lo que cambia al abrir una sesión está en `scripts/lib/harness.mjs`. Las órdenes que abren Claude Code no cambian por Codex.
- Codex elige el id de sus sesiones. La cola le pasa uno suyo en `FACTORY_LAUNCH`, y el primer evento de la sesión los une (`scripts/lib/codex-sessions.mjs`).
- Los agentes se lanzan con `scripts/codex.mjs`, no con los de Codex: así constan sus tokens y sus procesos.
- Un workflow solo puede usar `args`, `agent`, `parallel`, `phase` y `log`, que es lo que `scripts/codex.mjs` le da.
- La forma de los archivos de sesión está comprobada con Codex 0.149.1 y 0.180.0. Lo que solo tenga una de las dos necesita alternativa.

## Workflows

- Cada workflow vive en `plugins/factory/workflows/<nombre>.js` y lo lanza una skill. `meta` lleva solo valores literales y `meta.name` es igual al archivo.
- El script lleva el bucle y decide cuándo parar. Cómo trabaja cada agente está en `agents/`.
- Un agente que no contesta nunca cuenta como un resultado limpio.
- No tocan git ni GitHub, y no pueden preguntar a mitad.
- Los tests los ejecutan con agentes inventados. Cada `schema`, por debajo de 4096 caracteres: es el límite del modo automático.

## Eventos de `factory`

- El catálogo está en `plugins/factory/scripts/lib/catalog.mjs`. Un evento o una clave que no esté ahí se rechaza.
- Solo números, identificadores y palabras sueltas. Nunca código ni texto de la conversación o de la tarea.
- Lo que se puede medir (hora, duración, tokens, versión del flujo) lo pone el script, no la skill.
- Cada dato nuevo tiene que servir para decidir un cambio en el flujo. Si no sabes cuál, no lo añadas.
- Los tokens y la duración son acumulados dentro de una ejecución: se leen del último evento, no se suman. Las cuentas están en `scripts/lib/metrics.mjs`.
- Los hooks corren en todas las sesiones de todos los proyectos: en segundo plano, sin escribir nada en pantalla y sin fallar nunca.
- Una columna nueva se añade en `openStore` con `ALTER TABLE`: la base de datos del usuario ya existe.
- Un fallo al registrar nunca para el trabajo.
- Los datos viven en `~/.goiblas-factory/`, fuera del repo, que es público.

## Panel lateral de `factory`

- `hooks/panel.js` dibuja lo que `scripts/lib/panel.mjs` escribe en `~/.goiblas-factory/panels/`.
- Lo único que aporta es el plan mientras el usuario decide: en ese momento ninguna skill puede escribir. Lo coge con `tool.call` y no con un hook de `hooks.json`, porque nombrar ahí `ExitPlanMode` cambia cómo se abre `/plan` en todas sus sesiones.
- Lo que se pueda saber por un evento lo pone `panelFromEvent`, no la skill. La skill manda solo el título, el plan, las decisiones y lo que necesita del usuario.
- Los enlaces para probar la app los busca `panel.mjs links`, también solo con el panel abierto. Nunca enseñes uno que no se pueda abrir ya: ni un servidor parado ni el despliegue de otro commit. Las skills no dejan la app en marcha mientras esperan al usuario: agota su memoria.
- Las capturas siempre se pueden abrir pulsando. Dibujarlas es un extra: no todos los terminales saben, y se pregunta con `$.ui.blit` antes de dejarles hueco.
- La pestaña Cola es del proyecto, no de la sesión. Sus líneas las da `next.mjs view`, que se lanza solo con el panel abierto.
- Orden fijo y pocas líneas: primero qué necesita del usuario. Si algo no le ayuda a decidir o a situarse, no va.
- Un fallo del panel nunca para el trabajo ni pierde un evento.
- En `hooks/panel.js`, escribe `$.espacio.metodo` entero y no uses APIs de Node: `claude plugin validate` lo comprueba.

## Al cambiar algo

- Si renombras una skill, un agente o un workflow, actualiza todas sus menciones `<plugin>:<nombre>`. `scripts/check-references.mjs` falla si queda alguna rota.
- Si añades una skill o cambias su comportamiento, actualiza `README.md`: la tabla de skills, la sección de la skill y «Estructura».
- Antes de hacer commit, ejecuta `bash scripts/ci-checks.sh`. Es lo mismo que lanza el CI.
- Una comprobación nueva va en `scripts/ci-checks.sh`. El workflow la recoge sola.
- Para probar sin instalar: `claude --plugin-dir ./plugins/goiblas`. Dentro de la sesión, `/reload-plugins` recarga los cambios.
