# Suite completa

Las tareas de la cola se fusionan con solo los tests afectados. Aquí se pasa todo, una vez, sobre lo que ha quedado en la rama principal: es donde salen los choques entre PR y lo que nadie vio venir.

- **Con el identificador de una cola:** la abre la propia cola, y el usuario no está. No preguntes nada. Su sí a la lista es el permiso para crear las tareas de los fallos y para que la cola las arregle.
- **Sin identificador:** la ha pedido él, en este proyecto. Enseña los fallos y pregunta antes de crear tareas.

No arregles nada aquí, no toques la rama principal y no abras PR. Con cola, cada fallo lo arregla después una sesión suya, con su PR y su revisión, y se repite lo que falló. A los dos intentos sin conseguirlo, avisa al usuario.

## 1. Preparar

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" suite <cola>
git fetch origin <BASE>
git worktree add --detach .claude/worktrees/suite origin/<BASE>
```

El primer comando, solo con cola, da `repo`, `cwd`, `merged`, las PR que esta suite mira por primera vez, y `recheck`. `<BASE>` es la rama por defecto. Quédate en la carpeta principal y trabaja en la copia con rutas absolutas o `git -C`.

- Si las reglas del proyecto dicen cómo se crean sus worktrees, hazlo así, siempre en el commit de `origin/<BASE>`.
- Asegúrate de que git ignora `.claude/worktrees/`. Si no, añádelo al `info/exclude` de `git rev-parse --git-common-dir`.
- Si la copia ya existe, de una vez anterior, y no tiene cambios, llévala a ese commit. Con cambios, usa otro nombre y dilo.
- Instala las dependencias con el lockfile y copia lo que liste `.worktreeinclude`, sin enseñar su contenido.
- Si cada worktree lleva su base de datos o sus servicios, prepáraselos también a este. Nunca lances la suite contra la base de datos del usuario ni contra una que no sea local.

## 2. Pasarla

**Con `recheck` en `true`**, lo único nuevo son los arreglos de la suite anterior: `merged` son sus tareas. No la pases entera. Lee cada una con `gh issue view <N> -R <REPO>` y repite, sobre la rama principal, los archivos que fallaban con el comando que da, igual que entonces: si iba con la app compilada, compilada. Sin envolver. `checks` cuenta esos comandos. Si algo sigue fallando, sigue en "Mirar los fallos". Ya no hay tarea abierta, así que se crea otra, que enlaza la anterior y dice por qué no bastó.

Si es `false`, todo:

Si `## Cola` tiene una línea `Suite completa`, esos comandos. Si no, todos los checks de `## Implementación`, también los lentos. Sin esa sección, `lint`, `typecheck` y `test` de `package.json`. Que un proyecto pida solo los archivos relacionados con el cambio vale para las tareas, no para aquí.

De uno en uno, desde la copia y envueltos. Uno que pueda tardar más de 10 minutos, en segundo plano:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" run <nombre> -- <comando del proyecto>
```

Pásalos todos aunque falle uno: interesa la lista entera.

## 3. Mirar los fallos

Agrúpalos por causa, no por test. En cada grupo:

1. **Repite solo ese archivo.** Si pasa, es inestable: apúntalo y no crees tarea. No repitas la suite.
2. **Si vuelve a fallar**, lee el error y busca qué PR de `merged` lo trae, por los archivos que toca. Si no está claro, dilo: no hace falta demostrarlo.
3. **Mira si ya hay una tarea abierta**: `gh issue list -R <REPO> --state open --search "<1 o 2 palabras>"`. Si la hay, no crees otra.

Una tarea por causa, 3 como mucho. Con más, junta el resto en la última. El cuerpo lleva qué falla, el comando para verlo, el error en pocas líneas, la PR sospechosa y dos criterios: uno que se pueda comprobar, y este, tal cual: `- [ ] Los tests que fallaban pasan sin borrarlos, saltarlos ni exigirles menos. Si el equivocado es el test, no se cambia: se pregunta.` Sin claves ni datos personales:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type bug --title '<qué falla>' --label '<etiqueta de bug>' --ready '<etiqueta de listas>' --data '{"source":"suite"}' <<'EOF'
<cuerpo>
EOF
```

La etiqueta de bug es `type:bug`, salvo que `## Tareas` diga otra; añade `--create-label` si no existe. La de listas es `ready`, salvo que `## Cola` diga otra: con cola se arreglan ahora, y sin ella entran en la siguiente, que él aprueba. Quita `--ready` si el arreglo pide una decisión suya, si el equivocado parece el test o si haría algo que no se deshace. Un fallo de seguridad en un repo público no va a una tarea: se cuenta en el chat.

Si la suite no se puede pasar (no instala, no levanta la base de datos), el resultado es `blocked`, sin tarea.

## 4. Terminar

Para lo que hayas levantado y borra la copia. Primero, lo que `## Al fusionar` diga para limpiar un worktree: su base de datos, sus servicios. Después:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/apps.mjs" stop --session "${CLAUDE_SESSION_ID}"
git worktree remove .claude/worktrees/suite
```

Sin `--force`. Si no se deja borrar, dilo.

Enseña el resultado:

```
## Suite completa: en verde | con fallos | no se ha podido pasar

<commit> · <n> PR nuevas desde la anterior

- <check>: bien | falla, <n> tests
**Tareas creadas:** <enlaces, o quita la línea>
**Inestables:** <tests, o quita la línea>
```

Y, lo último, regístralo desde la carpeta principal. `result` es `pass` (también si solo hubo inestables), `fail` o `blocked`. `failed` y `flaky` cuentan causas y tests inestables:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" suite-done <cola> --data '{"result":"pass","checks":4,"failed":0,"flaky":0,"created":0}'
```

Con `fail`, añade `"needsUser":false` solo si cada causa tiene ya una tarea abierta que se puede hacer sin preguntarle: la que has creado con `--ready` o una que ya estaba y no espera una decisión suya. Con `true`, o sin ponerlo, su espacio sale en 🔴. Es `true` si alguna causa se ha quedado sin tarea, si el arreglo pide que elija o si es un fallo de seguridad que solo se cuenta en el chat.

Añade también `"tasks":[123,124]`, los números de las tareas que has creado ahora con `--ready`. La cola las arregla y después repite lo que falló. No van las que ya estaban, porque puede haber alguien con ellas y él no las ha aprobado, ni las que piden una decisión suya: con alguna de estas, `needsUser` es `true`.

En verde cierra este espacio de Herdr unos segundos después. Con fallos lo deja abierto y avisa al usuario: en 🟠 si ya están en tareas, en 🔴 si le necesitan. Si la cola los va a arreglar y nada le necesita, no hay aviso: lo dice el del final. Sin cola, en su lugar:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record next.suite --session "${CLAUDE_SESSION_ID}" --project <REPO> --data '{"result":"pass","checks":4,"failed":0,"flaky":0,"created":0}'
```
