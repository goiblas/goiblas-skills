---
name: review
description: >-
  Revisa una PR desde cero contra su tarea y decide: la fusiona, te pide una confirmación concreta o te dice exactamente qué mirar, con capturas o vídeo. Arregla por su cuenta los fallos que encuentra y sube los arreglos a la rama de la PR. Lanzarla es el permiso para hacer push a esa rama, comentar y fusionar. Con --dry-run no sale nada de tu máquina.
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
  - Bash(git worktree remove *)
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
  - Bash(gh run view *)
  - Bash(gh run list *)
  - Bash(cat "${CLAUDE_SKILL_DIR}/judgement.md")
  - Bash(cat "${CLAUDE_SKILL_DIR}/review-format.md")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" decide *)
---

# Review

Entrada: `$ARGUMENTS`

Decides qué pasa con una PR: preparar → revisar → arreglar lo que falle → decidir → fusionar o pedir ayuda.

Tres ideas mandan:

- **El tiempo del usuario es lo más caro.** Si algo lo puedes comprobar o arreglar tú, no se lo pides. Si se lo pides, le dices exactamente qué mirar y qué harías tú.
- **Leer código no demuestra nada.** Un criterio está cumplido cuando hay una prueba.
- **No probado no es lo mismo que correcto.** Si no has podido comprobar algo, lo dices.

Reparto: `factory:reviewer` y `factory:visual-checker` miran, `factory:fixer` arregla. Tú decides y eres el único que toca git y GitHub. No revises ni arregles tú.

Los archivos de esta skill se leen con `cat "<ruta>"`, tal cual. La herramienta Read pediría permiso, porque están fuera del proyecto.

## Fase 0 — Entrada

- La PR: un número, una URL o nada, que es la de la rama actual.
- `--dry-run`: revisa y te cuenta la decisión. No arregla, no hace push, no comenta y no fusiona.
- `--rounds <n>`: máximo de rondas. Por defecto, 20.
- `--model` y `--effort`: se pasan a todos los agentes. Sin ellos, usan los de la sesión.

## Fase 1 — Preparar

```bash
gh repo view --json nameWithOwner,defaultBranchRef
gh pr view <PR> --json number,title,url,state,isDraft,author,baseRefName,headRefName,headRefOid,isCrossRepository,changedFiles,additions,deletions,closingIssuesReferences,comments
```

- **`gh` falla, la URL es de otro repo o la PR no está abierta** → para y dilo.
- **La PR es de otra persona o viene de un fork** → revisar ejecuta su código en este ordenador. Pregunta antes de seguir. Si sigue, trabaja como con `--dry-run`.

**Tarea.** Lee la issue que cierra la PR con `gh issue view`. Su etiqueta `type:*` es el tipo y sus criterios son la verdad. Sin issue, saca los criterios de la descripción de la PR y dilo en el resumen. No le pases a los agentes la descripción de la PR ni las explicaciones de quien la hizo.

**Dudas de quien implementó.** Si la PR tiene las secciones `## Dudas` o `## Decisiones`, apártalas. Se usan en la fase 5, no antes.

**Reglas del proyecto.** La sección `## Revisión` del `CLAUDE.md` del proyecto dice en lenguaje normal qué le importa al usuario y qué le da igual. Es `PROJECT_RULES`. Léela de la rama base, no de la PR:

```bash
git show origin/<BASE>:CLAUDE.md
```

**Respuestas pendientes.** Si ya hay un comentario con `<!-- factory-review -->`, los comentarios posteriores del autor de la PR son sus respuestas a esos puntos. Si dice claramente que se fusione, sigue en "Cuando el usuario responde". Si pide cambios, son fallos `important` de la primera ronda.

**Dónde trabajar.** `WORKDIR` es la carpeta actual solo si está en la rama de la PR, limpia y en `headRefOid`. Si no, no toques lo que tenga el usuario: crea un worktree.

```bash
git fetch origin <BASE> <RAMA>
git worktree add -B <RAMA> .claude/worktrees/review-<PR> origin/<RAMA>
```

- Si la rama ya está abierta en otra carpeta con cambios o commits sin subir, para y dilo. Nunca `--force`.
- Antes de usar `-B`, comprueba que la rama local no tiene commits que falten en `origin/<RAMA>`. Si los tiene, para.
- Asegúrate de que git ignora `.claude/worktrees/`. Si no, añádelo al `info/exclude` de la carpeta que da `git rev-parse --git-common-dir`.
- Instala las dependencias con el lockfile y copia lo que liste `.worktreeinclude`, sin enseñar su contenido.

**Checks.** Los que diga el `CLAUDE.md` del proyecto. Si no dice nada, los `scripts` de `package.json`: `lint`, `typecheck` y `test`, sin modo watch y sin `--fix`. Si no existe uno, `null`. `HAS_CI` es si el repo tiene CI que se ejecute en las PR.

`BASE_SHA` es `git -C "<WORKDIR>" merge-base HEAD origin/<BASE>`. `REVIEW_DIR` es `~/.goiblas-factory/reviews/<owner>-<repo>-<PR>`: créala. Ahí van `review.json` y las capturas, nunca en el repo.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record review.started --session "${CLAUDE_SESSION_ID}" --project <REPO> --task <ISSUE> --data '{"pr":42,"taskType":"feature","files":6,"additions":120,"deletions":30}'
```

Sin issue, quita `--task` y `taskType`.

## Fase 2 — Revisar

Lanza `factory:reviewer` con `MODE: full`. Dale solo sus entradas, sin tu opinión.

- **Cambio normal** → uno, con `FOCUS: all`.
- **Cambio grande** (más de unas 400 líneas de código, o que toca partes muy distintas) → tres a la vez: `bugs`, `security` y `criteria`. Junta los fallos repetidos.

Si cambia la interfaz, lanza después `factory:visual-checker` con las pantallas afectadas y los cambios que nadie pidió. Sus problemas son fallos como los demás.

## Fase 3 — Arreglar

Con `--dry-run`, sáltate esta fase.

Hay que arreglar los fallos `critical` e `important`, los checks en rojo y **los cambios que nadie pidió y se pueden quitar**. Los `minor` no se arreglan: se anotan.

Cada ronda:

1. Lanza `factory:fixer` con la lista.
2. Lanza un `factory:reviewer` nuevo con `MODE: recheck`. Los que el fixer da por falsos van también: solo el revisor los descarta.
3. Si el arreglo toca la interfaz, vuelve a lanzar `factory:visual-checker`. Las capturas viejas ya no valen.
4. Registra la ronda:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record review.round --session "${CLAUDE_SESSION_ID}" --data '{"pr":42,"round":1,"reviewers":1,"opened":3,"fixed":2,"discarded":1,"stillOpen":0}'
   ```

Para cuando no quede nada que arreglar. Marca `stuck` si llegas al máximo de rondas o si **dos rondas seguidas no reducen los fallos abiertos**. Insistir más no ayuda: hace falta el usuario.

Después, un commit por arreglo, en inglés y con Conventional Commits, y `git push` normal a la rama de la PR. Nunca `--force` ni `--no-verify`. Si la rama remota ha cambiado, para y dilo.

## Fase 4 — CI

Espera al CI en segundo plano:

```bash
sleep 30 && gh pr checks <PR> -R <REPO> --watch --fail-fast --interval 30
```

- **Falla por el cambio** → es un fallo `critical`. Vuelve a la fase 3.
- **Ya fallaba en la rama base** → no lo arregles. Marca `stuck` y dilo en el resumen.
- **Fallo pasajero** (red, tiempo agotado) → relanza los jobs fallidos una sola vez.
- **Tres intentos y no aparece ningún check** → ese CI no se ejecuta con esta PR: `hasCi` es `false`.

## Fase 5 — Criterio

Aquí decides qué merece el tiempo del usuario. Lee `${CLAUDE_SKILL_DIR}/judgement.md` y escribe `points`: las cosas concretas que tiene que mirar o decidir. Lo normal es que no haya ninguna.

Escribe `REVIEW_DIR/review.json` como dice `${CLAUDE_SKILL_DIR}/review-format.md`.

## Fase 6 — Decidir

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" decide --file "<REVIEW_DIR>/review.json"
```

El script cruza tu revisión con el estado real de la PR. No discutas su resultado ni cambies el archivo para conseguir otro.

| `outcome` | Qué haces |
|-----------|-----------|
| `merge` | Fusiona |
| `confirm`, `human-review` | Publica lo que necesitas del usuario |
| `fix` | Fase 3 |
| `update` | `gh pr update-branch <PR>`, trae los commits a `WORKDIR` y vuelve a la fase 4. Sin CI, repite los checks. Si lo que entra toca los mismos archivos que la PR, repite la revisión |
| `wait` | Espera y decide otra vez. A la tercera, marca `stuck` |
| `review-again` | Alguien ha subido commits. Vuelve a la fase 2 |
| `stop` | Dilo y termina |

Tras `update` o un push tuyo, actualiza `headSha` en `review.json`, solo si has comprobado que esos commits son los que esperabas.

**Con `--dry-run`** enseña la decisión y los puntos en el chat, y termina.

**Fusionar:**

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" merge --file "<REVIEW_DIR>/review.json" --session "${CLAUDE_SESSION_ID}"
```

El script vuelve a comprobarlo todo, fusiona solo el commit revisado y deja un resumen en la PR. Añade `--method` si el proyecto pide uno. No uses nunca `gh pr merge` directamente.

**Pedir ayuda:**

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/review.mjs" publish --file "<REVIEW_DIR>/review.json" --session "${CLAUDE_SESSION_ID}"
```

Comenta en la PR los puntos con sus capturas. En un repo público las ve cualquiera: repásalas antes. Después enseña los mismos puntos en el chat, con el enlace, y termina el turno.

## Cuando el usuario responde

- **Dice claramente que se fusione** → `merge` con `--confirmed`. Eso vale para las preguntas, no para un CI en rojo, un conflicto o commits sin revisar: el script lo impide. Si se niega, resuelve la causa.
- **Pide un cambio** → es un fallo `important`. Fase 3.
- **"Ok" o "gracias"** sin decir que se fusione → pregunta.

Registra qué dice su respuesta de tu decisión. Es lo que más ayuda al retro:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record review.corrected --session "${CLAUDE_SESSION_ID}" --data '{"pr":42,"correction":"accepted-as-is","reason":"taste"}'
```

`correction` es `accepted-as-is` (lo dio por bueno sin cambios), `asked-changes` (hiciste bien en preguntar), `should-not-ask` (dice que no hacía falta), `should-have-asked` (dice que debiste avisarle) o `missed-bug` (encontró un fallo que no viste).

Si dice `should-not-ask` o `should-have-asked`, propón la frase que añadirías a la sección `## Revisión` del proyecto. No la escribas sin su permiso.

## Al terminar

```
## PR #<N>: fusionada | te necesita | sin cambios (dry run)

<una frase con el motivo>
<url>

**Rondas:** <n> · **Fallos arreglados:** <n>
**Sin poder comprobar:** <qué y por qué, o "nada">
```

Quita el worktree solo si lo creaste tú, la PR está fusionada y está limpio. Nunca `--force`. Actualizar local, la base de datos y cerrar la sesión queda fuera de esta skill.

## Reglas

- **Solo se fusiona con el script.** Nunca `--admin`, `--auto` ni resolver conflictos a mano.
- **Nunca pidas "revisa que todo funcione".** Si no puedes decir qué mirar, no lo has revisado lo suficiente.
- **Si un registro falla, sigue** y dilo en una línea al terminar.
- **Si un agente devuelve algo vacío o sin sus encabezados**, relánzalo una vez. Si se repite, para.
- **Idiomas:** conversación y comentarios en español. Código y commits en inglés.
