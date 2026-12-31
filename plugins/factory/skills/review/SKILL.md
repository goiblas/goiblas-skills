---
name: review
description: >-
  Revisa a fondo una PR abierta: intenta romperla, comprueba los criterios, usa la app y busca cómo simplificarla. Arregla lo que falla y decide si la fusiona o si te necesita, y entonces dice exactamente qué mirar. Tras fusionar, limpia y cierra la sesión de Herdr. La lanza factory:implement al abrir la PR, o tú a mano. Lanzarla es el permiso para hacer push a la rama de la PR, poner al día su descripción, comentar, crear tareas de bugs ajenos a la PR y fusionar. Con --dry-run no sale nada de tu máquina.
argument-hint: "[nº o URL de PR | vacío para la rama actual] [--dry-run] [--rounds <n>] [--model <modelo>] [--effort <nivel>]"
disable-model-invocation: true
allowed-tools:
  - Bash(git rev-parse *)
  - Bash(git status *)
  - Bash(git branch --show-current)
  - Bash(git fetch *)
  - Bash(git merge-base *)
  - Bash(git diff *)
  - Bash(git log *)
  - Bash(git worktree list *)
  - Bash(git worktree add *)
  - Bash(git -C * status *)
  - Bash(git -C * diff *)
  - Bash(git -C * log *)
  - Bash(git -C * rev-parse *)
  - Bash(git -C * merge-base *)
  - Bash(git show *)
  - Bash(gh repo view *)
  - Bash(gh pr view *)
  - Bash(gh pr checks *)
  - Bash(gh issue view *)
  - Bash(gh issue list *)
  - Bash(gh run view *)
  - Bash(gh run list *)
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/review/judgement.md")
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/review/review-format.md")
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/review/closing.md")
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/implement/run-app.md")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/panel.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/apps.mjs" stop *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/apps.mjs" room)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" add *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" decide *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" watch *)
  - Read(~/.goiblas-factory/**)
  - Edit(~/.goiblas-factory/**)
---

# Review

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`

La implementación ya comprobó que la PR hace lo que pedía la tarea. Esta revisión hace otra cosa: **intenta romperla**, mira qué se ha llevado por delante y si se puede hacer más simple. Después decide.

Tres ideas mandan:

- **El tiempo del usuario es lo más caro.** Si algo lo puedes comprobar o arreglar tú, no se lo pides. Si se lo pides, le dices qué mirar, por qué y cómo llegar.
- **Leer código no demuestra nada.** Un fallo se demuestra provocándolo. Un criterio, con una prueba.
- **Quien escribe no aprueba.** El veredicto es del revisor.

## Quién hace qué

- **`factory:pr-reviewer`** es el revisor. Es el mismo agente de principio a fin: recuerda lo que ha probado. Encuentra, demuestra, comprueba los arreglos y da el veredicto.
- **`factory:visual-checker`** usa la app en los tamaños que tocan.
- **Tú eres el autor.** Arreglas o discutes lo que encuentra, y eres el único que toca git y GitHub. No revisas ni cambias el veredicto.

Los archivos de esta skill se leen con `cat "<ruta>"`, tal cual. La herramienta Read pediría permiso, porque están fuera del proyecto. Donde pongan la variable de la carpeta del plugin, es `${CLAUDE_PLUGIN_ROOT}`.

## Fase 0 — Entrada

- La PR: un número, una URL o nada, que es la de la rama actual.
- `--dry-run`: revisa y cuenta la decisión. No arregla, no hace push, no comenta, no crea tareas, no fusiona y no cierra nada.
- `--rounds <n>`: máximo de rondas. Por defecto, 10.
- `--model` y `--effort`: se pasan a todos los agentes.

## Fase 1 — Preparar

```bash
gh repo view --json nameWithOwner,defaultBranchRef
gh pr view <PR> --json number,title,url,state,isDraft,author,baseRefName,headRefName,headRefOid,isCrossRepository,files,additions,deletions,closingIssuesReferences,comments
git fetch origin <BASE> pull/<PR>/head
```

- **`gh` falla, la URL es de otro repo o la PR no está abierta** → para y dilo.
- **La PR es de otra persona o viene de un fork** → revisar ejecuta su código en este ordenador: pregunta antes. Trabaja como con `--dry-run` y, al final, ofrece publicar los fallos como comentario para su autor.

**Tarea.** Lee la issue que cierra la PR. Su etiqueta `type:*`, o la que diga `## Tareas` del proyecto, es el tipo y sus criterios son la verdad. Sin issue, saca los criterios de la descripción de la PR y dilo en el resumen.

**Dudas de quien implementó.** Aparta las secciones `## Pedido y sin hacer`, `## Dudas`, `## Hecho sin pedirlo` y `## Decisiones` de la PR, las que haya. El revisor las recibe al final, no antes.

**Reglas del proyecto.** Las secciones `## Implementación`, `## Revisión`, `## CI`, `## Al fusionar` y `## Despliegue`. Pueden estar en el `CLAUDE.md` o en el `AGENTS.md`: lee los dos de la rama base, con `git show origin/<BASE>:CLAUDE.md` y `git show origin/<BASE>:AGENTS.md`. Que falte uno es normal. Una PR no puede cambiarse sus propias reglas. Si `## Revisión` dice que el usuario quiere fusionar él, `mergePolicy` es `ask`. Si no, `auto`.

**Respuestas pendientes.** Si ya hay un comentario con `<!-- factory-review -->`, los posteriores del usuario son sus respuestas. Sigue en "Cuando el usuario responde".

**Dos carpetas:**

- `COPY`, para el revisor. Ahí puede romper cosas sin tocar tu trabajo: `git worktree add --detach .claude/worktrees/review-<PR> <headRefOid>`. Si ya existe, de una revisión anterior, llévala a ese commit. Instala las dependencias con el lockfile y copia lo que liste `.worktreeinclude`, sin enseñar su contenido.
  Si el proyecto da a cada worktree su base de datos o sus servicios, prepáraselos también a `COPY`, como digan sus reglas. Con el `.env` copiado tal cual, las pruebas escribirían en la base de datos del usuario.
  No hagas `cd` a `COPY`: trabaja con rutas absolutas o `git -C`, porque al cerrar se borra.
- `WORKDIR`, donde se arregla: la carpeta que ya tenga abierta la rama, si está limpia y en `headRefOid`. Si nadie la tiene abierta, crea `.claude/worktrees/pr-<PR>` cuando haya algo que arreglar. Si está abierta con cambios o commits sin subir, para y dilo. Nunca `--force`.

Asegúrate de que git ignora `.claude/worktrees/`. Si no, añádelo al `info/exclude` de `git rev-parse --git-common-dir`.

**Checks.** Los que digan esas reglas. Si no, `lint`, `typecheck` y `test` de `package.json`, sin modo watch y sin `--fix`. Los agentes los reciben ya envueltos, y así los ejecutas tú también:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" run <nombre> -- <comando del proyecto>
```

Apunta con qué código exacto ha pasado cada uno y no lo repite mientras no cambie nada, aunque pasara en otra carpeta. El nombre y el comando son los mismos que en la implementación. Con `&&`, tuberías o variables, `-- bash -c '…'`.

Los que `## Implementación` marque como **lentos** van aparte, en `SLOW_CHECKS`: el revisor lanza solo los archivos que le hagan falta. Enteros se pasan una vez, en la fase 4, o al final de la cola si la tarea se implementó con `--suite-later`.

`TESTED` son los archivos lentos que ya han pasado enteros en `headRefOid`, si la PR se ha implementado en esta sesión: con qué comando y con la app en desarrollo o compilada. Solo lo que hayas visto en la salida, con el mismo código que tiene la PR. Sin ninguno, no lo pases. Es un hecho, no una opinión: no añadas nada más.

`HAS_CI` es si el repo tiene CI que se ejecute solo en las PR: mira el `on:` de sus workflows. Si `## CI` dice que corre en otro momento, como al publicar, es `false` y valen los checks locales.

`BASE_SHA` es `git -C "<COPY>" merge-base HEAD origin/<BASE>`. `REVIEW_DIR` es la carpeta que devuelve este comando, ya creada. Ahí van `review.json` y las capturas, nunca en el repo:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir reviews <owner>-<repo>-<PR>
```

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record review.started --session "${CLAUDE_SESSION_ID}" --project <REPO> --task <ISSUE> --data '{"pr":42,"taskType":"feature","files":6,"additions":120,"deletions":30}'
```

Sin issue, quita `--task` y `taskType`.

**Panel lateral.** La fase, las rondas, los enlaces y lo que necesitas del usuario salen solos de los registros y de `review.json`. Solo si la PR no se ha implementado en esta sesión, pon tú el título:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/panel.mjs" set --session "${CLAUDE_SESSION_ID}" <<'EOF'
{ "title": "<título de la PR>" }
EOF
```

Con `--rounds`, añade `"maxRounds": <n>`. Si `## Panel` del proyecto pide otros enlaces, van en `links`: `[{ "label": "Logs", "url": "https://…" }]`. La versión de prueba sale sola si GitHub conoce el despliegue. Si no, y el proyecto dice cuál es, va ahí con la etiqueta `Versión de prueba`.

**Capturas.** Cada vez que `visual-checker` termine, manda al panel las de "Capturas para el panel", todas, con su tamaño: `mobile`, `tablet` o `desktop`. Sustituyen a las anteriores. Solo se ven en este ordenador.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/panel.mjs" set --session "${CLAUDE_SESSION_ID}" <<'EOF'
{ "shots": [{ "label": "Carrito", "size": "mobile", "path": "<REVIEW_DIR>/media/carrito-mobile.png" }] }
EOF
```

## Fase 2 — Revisar

Lanza `factory:pr-reviewer` con `COPY`, `BASE_SHA`, la tarea, los checks, `SLOW_CHECKS`, `TESTED` y `PROJECT_RULES`. **Guarda su ID.** No le cuentes por qué está hecho así ni lo que tú crees que falla.

Él elige las pruebas según el riesgo del cambio y lo dice en su informe.

**Las pantallas, a la vez.** Si la PR cambia la interfaz, no esperes a ese informe: lanza `factory:visual-checker` en el mismo momento que al revisor. Usa la app de `WORKDIR`, porque el revisor rompe y para la de `COPY`. Solo si se cumple todo:

- `WORKDIR` existe, está limpia y en `headRefOid`.
- No es la carpeta principal, o el proyecto no tiene base de datos: se van a crear datos.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/apps.mjs" room` contesta `yes`. Son dos copias de la app en marcha a la vez, y sin memoria libre todo va más lento. Míralo justo antes de lanzarlo.

Sus entradas: `WORKDIR`; `MEDIA_DIR`, `REVIEW_DIR/media`; `SCREENS`, las pantallas que cambian según el diff y los criterios de la tarea, con sus tamaños; `UNREQUESTED`; `PROJECT_RULES`, y `APP_URL` si esta sesión ya tiene levantada la app de `WORKDIR` en ese commit.

**No toques `WORKDIR` hasta que termine**, tampoco en las fases 3 y 4: ni arreglos, ni tests, ni parar su app. Aunque el revisor acabe antes.

Con los dos informes, compara. Las pantallas, criterios, tamaños o cambios sin pedir que marque el revisor y no se hayan mirado, míralos con otro `visual-checker`, solo esos. Pásale al revisor lo que se haya encontrado.

**Si no se cumple algo**, en fila: espera el informe y, si marca interfaz, lanza `visual-checker` con `WORKDIR` igual a `COPY` y las pantallas que dé el revisor.

**En qué tamaños se mira.** En los tres: móvil, tableta y escritorio. Solo se quita uno si lo dice `## Revisión`, para todo el proyecto o para una parte, como "El editor, solo en escritorio".

- La regla vale para las pantallas de esa parte. Si la PR toca también otras, esas se miran en los suyos.
- Si un criterio de la tarea habla de un tamaño, ese se mira aunque la regla lo quite.
- Que una pantalla ya se viera mal en un tamaño, o que no se pueda mirar, no es una regla.

## Fase 3 — Hablarlo y arreglar

Con `--dry-run`, sáltate esta fase.

Para cada fallo `critical` o `important`, cada cambio que nadie pidió y cada simplificación:

- **De acuerdo** → arréglalo en `WORKDIR`. Hazlo tú si es corto o conoces el código. Si no, lanza `factory:fixer`. El test que demostraba el fallo entra en el arreglo solo si protege algo que importa (dinero, permisos, datos, un flujo principal) o que se rompe con facilidad, y ningún otro test se enteraría. Si no, basta con que el revisor lo repita.
- **En desacuerdo** → no lo arregles. Contesta con un hecho: el requisito que lo pide, el código que lo evita, un test que pasa. "Era a propósito" no vale si la tarea no lo dice.
- **La respuesta es del usuario:** funciona, pero hay que elegir, como dos formas de hacer lo mismo sin una claramente mejor → no lo arregles. Queda como `asked` y será un punto.

Lo `minor` se anota y no se arregla, salvo que sea una línea al lado de otro arreglo.

Un commit por arreglo, en inglés y con Conventional Commits, y `git push` normal. Nunca `--force` ni `--no-verify`. Si la rama remota ha cambiado, para y dilo. Lleva `COPY` al commit nuevo: `git -C "<COPY>" switch --detach --discard-changes <sha>`.

Contesta al **mismo revisor** con `SendMessage` y su ID:

```
RONDA <n>. La copia está en <sha>.
F1: arreglado en <sha>.
F2: no estoy de acuerdo. <hecho que lo demuestra>
TESTED: <archivos lentos que has pasado enteros en ese sha y en qué modo, o quita la línea>
```

Él comprueba cada arreglo y contesta a cada desacuerdo: lo retira o lo demuestra. **Un desacuerdo se habla dos veces como mucho.** Si sigue, queda como `disputed` y lo decide el usuario.

Si no se puede continuar con él, lanza uno nuevo y dale la lista de fallos con su estado.

Registra cada ronda:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record review.round --session "${CLAUDE_SESSION_ID}" --data '{"pr":42,"round":1,"opened":3,"fixed":2,"discarded":1,"stillOpen":0}'
```

Si un arreglo toca la interfaz, por pequeño que sea, repite `visual-checker` en las pantallas que cambia: las capturas viejas ya no valen. Con las mismas condiciones que en la fase 2, a la vez que el revisor comprueba la ronda.

Acaba cuando no quede nada abierto. Marca `stuck` si llegas al máximo de rondas o si **dos seguidas no reducen los fallos abiertos**.

## Fase 4 — Checks completos y CI

Con todo cerrado, sin ningún `visual-checker` en marcha y antes del veredicto. Hay que verlos pasar en el commit que se va a fusionar.

**Sin CI en la PR**, pasa todos los checks, también los lentos salvo con `--suite-later`, envueltos y en una carpeta limpia en `headSha`. Sirve `WORKDIR`. Si no existe, créala. `COPY` no: tiene los tests de usar y tirar del revisor. Los que ya constan terminan al momento. Uno que pueda tardar más de 10 minutos, en segundo plano.

**Con `--suite-later`**, haya CI o no, los lentos no se pasan enteros: van en `localChecks` como `deferred`. A cambio, lanza en `WORKDIR`, sin envolver, sus archivos afectados en el commit final:

- Los que prueban lo que toca la PR. Elígelos tú, por la función, la ruta o la tabla. `--changed` no ve SQL, esquema, dependencias ni configuración: ahí busca qué tests usan eso.
- Si toca algo que usa media aplicación, como permisos, sesión o una tabla central, los de los flujos principales que pasan por ahí. No la suite.
- Los que el revisor ya pasó y ningún commit posterior toca no se repiten.

Lint, tipos y unitarios sí se pasan enteros. Si `decide` contesta `check` por `deferred-checks`, la cola ya no existe y nadie pasará la suite: pasa entonces los lentos enteros, aquí.

**Cuando algo falla:**

- **Falla por el cambio** → es un fallo `critical`, con `foundBy` `check`. Fase 3, y después repite solo lo que falló y lo que diga `decide`.
- **Falla un test que no tiene que ver** → repite solo ese archivo. Si pasa, repite el check entero una vez y apunta el test como inestable en el resumen. Si vuelve a fallar, mira si ya fallaba en la rama base.
- **Ya fallaba en la rama base** → no lo arregles. Marca `stuck` y dilo en el resumen.

**Si `## CI` pide el CI para una PR como esta**, por ejemplo porque cambia dependencias, lánzalo en su rama con `gh workflow run <archivo> --ref <rama>` y espera en segundo plano con `gh run watch <id> --exit-status`. Si falla, es un fallo `critical`, con `foundBy` `ci`.

**Con CI en la PR**, no repitas en local lo que ya pasa él. En segundo plano: `sleep 30 && gh pr checks <PR> -R <REPO> --watch --fail-fast --interval 30`.

- **Falla por el cambio** → es un fallo `critical`, con `foundBy` `ci`. Fase 3.
- **Ya fallaba en la rama base** → no lo arregles. Marca `stuck` y dilo en el resumen.
- **Fallo pasajero** → relanza los jobs fallidos una sola vez.
- **El repo tiene CI, pero tras tres intentos no aparece ningún check, o sus jobs no llegan a empezar** (por ejemplo, sin minutos) → si no aparece ninguno, `hasCi` es `false` y pasas los checks locales. Si aparecen en rojo, marca `stuck` y dilo: un CI en rojo no se salta.

## Fase 5 — Veredicto

Pide al mismo revisor el veredicto con `MODE: verdict`. Pásale ahora las dudas y decisiones de la implementación, el contenido de `${CLAUDE_PLUGIN_ROOT}/skills/review/judgement.md`, lo que vio `visual-checker` y los desacuerdos.

Escribe con ello `REVIEW_DIR/review.json`, como dice `${CLAUDE_PLUGIN_ROOT}/skills/review/review-format.md`. Puedes aclarar un texto. No puedes quitar un punto, un fallo ni bajar su gravedad.

**Que la PR cuente lo que hay ahora.** Si la revisión ha resuelto algo que la descripción da por pendiente, o ha quitado o cambiado algo que da por hecho, actualízala antes de decidir. Lo resuelto se borra, no se tacha ni se comenta. Lo que siga igual no se toca. Con `--dry-run`, no.

- **La implementaste en esta sesión** → corrige `RUN_DIR/run.json` (`undeclared`, `decisions`, `criteria`, `unchecked`, `changes`) y saca el texto otra vez, que también pone al día el panel. Si el repo tiene plantilla de PR, pásalo a sus secciones como al abrirla:

  ```bash
  node "${CLAUDE_PLUGIN_ROOT}/scripts/implement.mjs" body --file "<RUN_DIR>/run.json" --out "<RUN_DIR>/pr.md" --session "${CLAUDE_SESSION_ID}"
  gh pr edit <PR> -R <REPO> --body-file "<RUN_DIR>/pr.md"
  ```

- **Si no** → cambia solo esas líneas de la descripción que ya tiene.

**Bugs que ya estaban antes de la PR.** Los que el revisor ha demostrado se registran como tarea, 3 como mucho. Busca primero si ya existe con `gh issue list -R <REPO> --state open --search "<1 o 2 palabras>"`. El cuerpo lleva qué falla, los pasos y un criterio, y dice que salió al revisar esta PR:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type bug --title '<qué falla>' --label '<etiqueta de bug>' --data '{"source":"review"}' <<'EOF'
<cuerpo>
EOF
```

La etiqueta es `type:bug`, salvo que `## Tareas` diga otra. Añade `--create-label` si no existe. Un bug que causa esta PR no va a una tarea: se arregla aquí. Un fallo de seguridad en un repo público tampoco: va como punto, sin detalles, y se cuenta en el chat.

## Fase 6 — Decidir

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" decide --file "<REVIEW_DIR>/review.json"
```

El script cruza el veredicto con el estado real de la PR. No discutas su resultado ni cambies el archivo para conseguir otro.

| `outcome` | Qué haces |
|-----------|-----------|
| `merge` | Fusiona y cierra |
| `confirm`, `human-review` | Publica lo que necesitas del usuario |
| `fix` | Fase 3 |
| `update` | `gh pr update-branch <PR>`, trae los commits y vuelve a la fase 4. Si lo que entra toca los mismos archivos, díselo al revisor |
| `check` | Falta registro de que esos checks pasen en el commit de la PR, o se dejaron para una cola que ya no existe. Fase 4 con los que diga, y decide otra vez. Si siguen sin constar, marca `stuck` |
| `wait` | Espera y decide otra vez. A la tercera, marca `stuck` |
| `review-again` | Alguien ha subido commits. Pásaselos al revisor |
| `stop` | Si se ha fusionado o cerrado, sigue en "Cerrar". Si no, dilo y termina |

Tras un push tuyo o `update`, actualiza `headSha` solo si has comprobado que esos commits son los que esperabas.

**Con `--dry-run`**, añade al comando `--dry-run --session "${CLAUDE_SESSION_ID}"`, que registra los eventos. Enseña la decisión y los puntos en el chat, borra `COPY` y termina.

**Fusionar:**

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" merge --file "<REVIEW_DIR>/review.json" --session "${CLAUDE_SESSION_ID}"
```

El script vuelve a comprobarlo todo, fusiona solo el commit revisado y deja un resumen en la PR. Nunca uses `gh pr merge` directamente. Después, "Cerrar".

**Pedir ayuda.** La respuesta puede tardar horas, así que no se queda nada levantado: ni la app de `WORKDIR` ni la de `COPY`. Primero, si el proyecto tiene su comando para parar el entorno, lánzalo en las dos carpetas, como dice "Pararla" de `${CLAUDE_PLUGIN_ROOT}/skills/implement/run-app.md`. Los procesos que queden de esta sesión los para `publish`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" publish --file "<REVIEW_DIR>/review.json" --session "${CLAUDE_SESSION_ID}"
```

Comenta en la PR los puntos con sus capturas. En un repo público las ve cualquiera: repásalas antes. No borres las carpetas, sus `.env` ni sus bases de datos: hacen falta si pide cambios. Enseña los mismos puntos en el chat con el enlace.

**Si hay interfaz**, pon `{ "runnable": true }` en el panel y di que con «levántala» se la abres en su ordenador.

Después espera la respuesta en segundo plano, con 2 horas de límite para el comando:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" watch --file "<REVIEW_DIR>/review.json" --minutes 115
```

Termina cuando el usuario contesta en la PR, la fusiona o la cierra. Si acaba con `timeout`, no lo relances.

## Cuando el usuario responde

En el chat o en la PR, vale igual. `watch` solo devuelve comentarios de su cuenta.

- **Dice claramente que se fusione** → `merge` con `--confirmed`. Eso vale para las preguntas, no para un CI en rojo, un conflicto o commits sin revisar.
- **Pide un cambio** → es un fallo `important`, con `foundBy` `user`. Fase 3. La app y los servicios de `WORKDIR` y `COPY` están parados: levanta los que hagan falta antes de seguir, con el mismo comando y el mismo `.env`. Sus datos siguen ahí: no los prepares de cero. Al volver a pedirle algo, se paran otra vez.
- **La ha fusionado o cerrado él** → "Cerrar".
- **"Levántala"** → sigue `${CLAUDE_PLUGIN_ROOT}/skills/implement/run-app.md`. No contesta a los puntos: sigue esperando su respuesta.
- **"Ok" o "gracias"** sin decir que se fusione → pregunta.

Registra qué dice su respuesta de tu decisión. Es lo que más ayuda al retro:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record review.corrected --session "${CLAUDE_SESSION_ID}" --data '{"pr":42,"correction":"accepted-as-is","reason":"taste"}'
```

`correction` es `accepted-as-is` (lo dio por bueno sin cambios), `asked-changes` (hiciste bien en preguntar), `should-not-ask` (no hacía falta), `should-have-asked` (debiste avisarle) o `missed-bug` (encontró un fallo que no viste).

Con `should-not-ask` o `should-have-asked`, propón la frase que añadirías a `## Revisión`. También si te dice que un tamaño de pantalla no hacía falta: `- Tamaños: <parte>, solo en <tamaños>.` No la escribas sin su permiso.

## Cerrar

Solo cuando la PR está fusionada o cerrada. Lee `${CLAUDE_PLUGIN_ROOT}/skills/review/closing.md` y síguelo.

## Reglas

- **Solo se fusiona con el script.** Nunca `--admin`, `--auto` ni resolver conflictos a mano.
- **Nunca pidas "revisa que todo funcione".** Si no puedes decir qué mirar, no lo has revisado lo suficiente.
- **No arregles lo que la PR no toca.** Va a una tarea.
- **Si un registro o el panel falla, sigue** y dilo en una línea al terminar.
- **Si un agente devuelve algo vacío**, pídeselo otra vez. Si se repite, para.
- **Idiomas:** conversación y comentarios en español. Código y commits en inglés.
