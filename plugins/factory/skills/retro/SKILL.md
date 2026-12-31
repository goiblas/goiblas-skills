---
name: retro
description: >-
  Revisa cómo ha ido el flujo de trabajo de factory con los eventos guardados en local y propone como mucho tres cambios para mejorarlo, cada uno con su dato y el número que debería moverse. Comprueba también si los cambios anteriores funcionaron. No cambia nada sin tu sí, y entonces lo deja en una PR de goiblas-skills. Se puede programar cada semana.
argument-hint: "[--weeks <n> | schedule [día] [hora] | unschedule]"
disable-model-invocation: true
allowed-tools:
  - Bash(git status *)
  - Bash(git log *)
  - Bash(gh pr list *)
  - Bash(gh pr view *)
  - Bash(gh issue view *)
  - WebFetch(domain:platform.claude.com)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record retro.*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir retros *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" list *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/retro.mjs" collect)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/retro.mjs" report *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/retro.mjs" prices *)
  - Read(~/.goiblas-factory/**)
  - Edit(~/.goiblas-factory/**)
---

# Retro

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`

El objetivo es **mejorar el flujo**, no hacer un informe. Un retro que dice "todavía no lo sé, no cambies nada" es un buen retro. Uno que inventa una tendencia estropea lo que funcionaba.

**`schedule [día] [hora]`** → `node "${CLAUDE_PLUGIN_ROOT}/scripts/retro.mjs" schedule --cwd <carpeta de goiblas-skills>`. Sin más, los domingos a las 09:30. Para otro momento, `--day` en inglés y `--time`. Si sale con código 2, falta el temporizador: di que se instala con `/factory:followup install` y no lo instales tú. **`unschedule`** → el mismo script. En los dos casos, termina aquí.

## 1. Datos

Lanza los comandos tal cual están escritos, con su ruta entera: con otra forma piden permiso.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record retro.started --session "${CLAUDE_SESSION_ID}" --data '{"weeks":1}'
node "${CLAUDE_PLUGIN_ROOT}/scripts/retro.mjs" collect
node "${CLAUDE_PLUGIN_ROOT}/scripts/retro.mjs" report --weeks 1 --before 4
```

`collect` pregunta a GitHub qué ha sido de las PR: fusionadas, cerradas o revertidas. `report` da los números de este periodo (`current`) y de las semanas anteriores (`before`).

**Dinero.** Si `pricesFrom` es `null` o tiene más de un mes, busca los precios oficiales de los modelos que salen en los datos en la página de precios de quien los hace (Anthropic, OpenAI) y guárdalos con `retro.mjs prices`, en dólares por millón de tokens: `input`, `output`, `cacheRead`, `cacheWrite` (5 minutos) y `cacheWrite1h` (una hora). Si un modelo tiene varios tramos, el más bajo. Repite el `report`. Si no los encuentras, usa tokens. Con una suscripción es un equivalente, no una factura: dilo una vez. Sirve para comparar semanas, no como importe exacto: no incluye lo que Claude escribe después del último registro de cada fase.

## 2. Leer los números

Se miran los cuatro **juntos**, porque mejorar uno puede empeorar otro. Menos rondas es peor si suben los bugs escapados.

| | Va mal si |
|-|-----------|
| **Calidad** | Hay bugs escapados, PR revertidas, problemas tras el despliegue o correcciones del usuario |
| **Coste** | Sube el coste por tarea fusionada, hay rondas sin avance o muchos fallos falsos |
| **Autonomía** | Se para a preguntar lo que no hacía falta (`should-not-ask`), se interrumpe o se abandona |
| **Velocidad** | Sube el tiempo de trabajo, o el de espera al usuario |

**Cuánto te puedes fiar:**

- **Menos de 5 casos en cualquiera de los dos periodos no es una tendencia.** Di el número y "aún no se sabe". Para ver más, amplía con `--weeks 4 --before 8`.
- **Un caso grave sí basta para mirar.** Un bug escapado o una PR revertida se investigan uno a uno: no son estadística.
- **Compara lo comparable:** el mismo tipo de tarea y el mismo camino. Están en `byTaskType` y `byRoute`, dentro de cada periodo. Una semana de tareas grandes siempre sale más cara.
- **Descarta lo de fuera.** Un cambio de versión de Claude Code, de modelo o de esfuerzo mueve los números sin que el flujo tenga culpa.
- **¿Modelo demasiado potente?** Mira `tasks`: tiempo, líneas, rondas, esfuerzo y tokens de salida por modelo de cada tarea, y `byModel`. Es candidato el modelo más caro en tareas del mismo tipo y camino que salen pequeñas, con pocas rondas y sin correcciones. Que salgan bien no demuestra que sobre: propón probar uno más barato en ese tipo de tarea o en un agente, solo un cambio cada vez, y mide después las rondas, las correcciones y los bugs escapados. Con otro esfuerzo, no son comparables.
- **La prueba de Sonnet** está en `trial`, desde que empezó. En las tareas `quick` sin nadie delante, `arms.sonnet` son las que construyó Sonnet y `arms.session` las del modelo de la sesión. Enseña los dos grupos en una tabla en el informe mientras haya datos.
  - Comprueba antes que vale: `builtBy` con un solo modelo por grupo y `lines` parecidas.
  - Con menos de `tasksPerArm` revisadas en cada uno, di cuántas van y no propongas nada. Un bug escapado o una PR revertida sí se miran ya.
  - Completa: si Sonnet tarda menos (`buildMinutes` y `workMinutes`) y no deja más fallos (`reviewFindingsPerTask`, `corrected`, `escapedBugs`), propón que construya siempre las `quick`. Si no, propón quitar la prueba. Con tan pocas tareas solo se ven diferencias grandes: si es pequeña, dilo.
  - En `byModel`, estas tareas salen con el modelo que más escribe, que suele ser el de la sesión y sus revisores: no uses ese número para juzgar a Sonnet.
- **`null` es que no se sabe**, no cero. Las paradas por permisos en sesiones `claude -p` no se apuntan: cero interrupciones no las incluye.
- **Para comparar periodos de distinta duración, tasas y no recuentos:** `escapedBugsPerMergedTask`, no `escapedBugs`. Vale también para el `baseline` de una propuesta.

## 3. ¿Funcionó lo anterior?

Por cada cambio de `changes` con `decision` `accepted`, compara su `metric` con el `baseline`, desde que se fusionó:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record retro.measured --session "${CLAUDE_SESSION_ID}" --data '{"change":"fewer-visual-checks","metric":"cost.dollarsPerMergedTask","baseline":2.4,"value":1.9,"result":"better"}'
```

`result` es `better`, `same`, `worse` o `unknown`, si aún hay pocos casos. **Lo que ha empeorado, o sigue igual tras 10 tareas, se propone deshacer.** El flujo solo debe crecer con lo que demuestra que sirve.

## 4. Buscar la causa

Elige como mucho tres problemas, por lo que cuestan y no por lo fáciles que son. Para cada uno, lee la skill o el agente que lo provoca y, si hace falta, las PR concretas. No propongas nada que no puedas explicar con una causa.

| Señal | Suele ser |
|-------|-----------|
| Bugs escapados con el mismo `probe` (`escapedByProbe`) | El revisor no elige esa prueba cuando toca: `agents/pr-reviewer.md` |
| `findingsMissedBy` con mucho `implement` | Falta una comprobación antes de la PR: `agents/reviewer.md` o `builder.md` |
| `findingsMissedBy` con mucho `task`, o criterios cambiados a mitad | La tarea no pregunta algo: `skills/create-task/types.md` |
| Fallos falsos | Un revisor sin pruebas suficientes |
| `should-not-ask` con el mismo motivo | El criterio: `skills/review/judgement.md`, o `## Revisión` de ese proyecto |
| Una decisión repetida o corregida | Falta una regla en el `CLAUDE.md` o `AGENTS.md` de ese proyecto |
| Una prueba que se lanza mucho y nunca encuentra nada | Se está usando donde no toca. Mira antes si lo que evita es grave |
| Un agente que gasta mucho y aporta poco | Quitarlo, juntarlo o darle un modelo más barato |
| Un camino con muchas correcciones | Se elige mal: la tabla de caminos de `skills/implement/SKILL.md` |
| Una categoría de `audits` que el usuario casi siempre rechaza | Se busca algo que no le importa: `agents/product-auditor.md` |
| Colas que acaban por `failures`, o con muchas esperándole (`queues`) | Se eligen tareas que no estaban listas, o los límites no son los buenos: `skills/next/SKILL.md` |
| `suites` con `fail` a menudo, sobre todo con muchas PR en `merged` | Las tareas eligen mal los tests afectados (fase 4 de `skills/review/SKILL.md`), o la cola es demasiado larga para una sola suite |
| `suites` con `fail` y `round` de 1 o 2 | Lo que arregla la cola sola no aguanta: mira las tareas que crea `skills/next/suite.md`, o deja de arreglarlo sin el usuario |
| Interrupciones por permisos | Falta una regla en `allowed-tools` |

**Quitar vale lo mismo que añadir.** Si propones una instrucción nueva, mira si sobra otra.

## 5. Informe

Guárdalo como `report.md` en la carpeta que da `node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir retros <AAAA-MM-DD>`, y enséñalo en el chat. Cabe en una pantalla:

```
## Retro · <fechas> · <n> tareas fusionadas

<una frase: qué ha ido bien, qué ha ido mal, o que aún no se sabe>

| | Esta semana | Antes | |
|-|-------------|-------|-|
| Bugs escapados o revertidos | | | |
| Coste por tarea | | | |
| Fusionadas sin ti | | | |
| Trabajo · esperándote | | | |

### Cambios anteriores
- <cambio> — <funcionó, no funcionó o aún no se sabe, con el dato>

### Propuestas
1. **<qué cambiar>**
   - Dato: <número y cuántos casos>
   - Causa: <por qué pasa>
   - Cambio: <archivo, y la frase que se quita y la que se pone>
   - Debería mejorar: <métrica>. Podría empeorar: <métrica>
```

La última columna dice "mejor", "peor", "igual" o "pocos datos". Sin propuestas que merezcan la pena, dilo y termina en el paso 7.

## 6. Decidir

Espera la respuesta del usuario, que puede tardar. Registra cada propuesta con lo que diga, también las que rechaza, para no repetirlas:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record retro.proposed --session "${CLAUDE_SESSION_ID}" --data '{"change":"fewer-visual-checks","area":"review","metric":"cost.dollarsPerMergedTask","direction":"down","baseline":2.4,"decision":"accepted"}'
```

`change` es un identificador corto en inglés. `metric` es su ruta en el `report`. `decision` es `accepted`, `rejected` o `later`. No vuelvas a proponer algo rechazado sin un dato nuevo.

**Las aceptadas**, y solo esas:

- **Del flujo** → en el repo `goiblas-skills`: una rama desde la principal al día, un commit por propuesta, los checks que diga su `CLAUDE.md` y una PR con la causa de cada una y la métrica que debería moverse. No la fusiones: cambia cómo trabajas en todos los proyectos. Si la sesión no está en ese repo, pregunta dónde está.
- **De un proyecto** → enseña el texto exacto para su `CLAUDE.md`, o su `AGENTS.md` si es ahí donde tiene las reglas, y espera otro sí antes de escribirlo.

El repo es público. En la PR no van nombres de otros proyectos, tareas, rutas ni cifras de los eventos: esas se quedan en `report.md`.

## 7. Terminar

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record retro.finished --session "${CLAUDE_SESSION_ID}" --data '{"weeks":1,"merged":6,"proposed":2,"accepted":1}'
```

## Reglas

- **Los datos no salen del ordenador.** No los subas, no los pegues en una PR y no crees tareas con ellos.
- **No toques la base de datos a mano.** Solo con los scripts.
- **Si falla un registro, sigue** y dilo al terminar.
