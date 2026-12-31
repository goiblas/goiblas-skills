---
name: audit-tests
description: >-
  Audita los tests de un proyecto: qué comportamientos protegen, cuáles sobran, son frágiles, tardan demasiado o fallan sin motivo, y qué cosas importantes no protege nadie. Lo demuestra rompiendo el código en una copia desechable (mutation testing). Con `check` compara la protección antes y después de un cambio. Nunca borra ni cambia un test: crea en GitHub solo las tareas que elijas.
argument-hint: "[parte o suite | vacío para todo el proyecto] | check <PR o rama>"
disable-model-invocation: true
allowed-tools:
  - Bash(git rev-parse *)
  - Bash(git ls-files *)
  - Bash(git log *)
  - Bash(git grep *)
  - Bash(git merge-base *)
  - Bash(git diff *)
  - Bash(git status *)
  - Bash(git fetch *)
  - Bash(git worktree list *)
  - Bash(git worktree add --detach *)
  - Bash(gh repo view *)
  - Bash(gh run list *)
  - Bash(gh run view *)
  - Bash(gh issue list *)
  - Bash(gh pr view *)
  - Bash(cat "${CLAUDE_SKILL_DIR}/mutation.md")
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/agents/builder.md")
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" stats *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/test-report.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/mutation-report.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" status)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir tests *)
  - Read(~/.goiblas-factory/**)
  - Edit(~/.goiblas-factory/**)
---

# Audit tests

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`. Si empieza por `check`, ve directo a "Comprobar un cambio".

Buscas tener **menos tests y la misma protección en lo que importa o falla con facilidad**: qué importa → medir → buscar → demostrar → enseñar → crear las tareas que elija el usuario.

Cuatro ideas mandan:

- **Primero qué importa.** Sin saber qué dolería que fallara, no se sabe qué test sobra ni cuál falta.
- **El tiempo decide el orden.** Quitar cien tests de un milisegundo no ahorra nada, salvo que den trabajo al cambiar el código.
- **Que sobra se demuestra.** Un test sobra si, al romper lo que comprueba, otro se entera. Que se parezcan no basta.
- **Quitarlo es lo último.** Antes: juntarlo con otro, acortarlo, bajarlo a un nivel más rápido o lanzarlo en otro momento.

## 1. Preparar

```bash
gh repo view --json nameWithOwner,defaultBranchRef
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir tests <owner>-<repo>
node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" status
cat "${CLAUDE_PLUGIN_ROOT}/agents/builder.md"
```

- La segunda devuelve `TESTS_DIR`. Su `history.md`, si está, dice qué zonas se han mirado, qué se propuso y qué descartó el usuario y por qué. No lo repitas, salvo que haya cambiado.
- **Si hay una cola en marcha, en este proyecto o en otro, no lances suites ni mutaciones aquí**: ralentizan las tareas y las medidas salen mal. Usa los datos que ya hay, deja lo demás en "Sin demostrar" y dilo.
- De `builder.md` solo cuenta el trozo que empieza en "Se queda un test solo si cumple las dos". Es el criterio de `/factory:implement` para los tests nuevos, y aquí es el mismo: si no, uno escribiría lo que el otro quita. Para quitar uno que ya existe hace falta además demostrarlo.

Lee en el `CLAUDE.md` y el `AGENTS.md` cómo se lanzan los tests, cuáles son lentos, `## CI` y lo que digan que es delicado. Si hay un `AGENTS.md` en la carpeta de los tests, también: ahí están las trampas del proyecto.

## 2. Qué importa

Haz una lista corta, de 5 a 12 comportamientos, con palabras del producto: "nadie ve facturas de otra cuenta", "el total cobra el IVA del país". Sale de:

- **Lo que duele si falla:** dinero, permisos, pérdida de datos, lo que no se deshace, los flujos principales.
- **Lo que falla de verdad.** Los archivos con más arreglos y los bugs cerrados:

  ```bash
  git log --since='6 months ago' -i --grep='^fix' --name-only --format= | sort | uniq -c | sort -rn | head -30
  gh issue list --state closed --label <etiqueta de bug> --limit 50 --json number,title
  ```

Con esa lista elige **qué zonas mirar a fondo**: las de la parte que te hayan pedido o, sin nada, las 3 que más pesen entre tiempo de tests, bugs y riesgo que no estén en `history.md`. El resto se queda para otra vez. Dilo en una línea, sin preguntar.

## 3. Inventario

De todo el proyecto, por archivo de test y con datos, sin leerlos uno a uno: nivel (unitario, integración, navegador), número de tests, segundos y zona. De las zonas elegidas, lee los tests y apunta **qué comportamiento protege cada archivo**.

### Tiempo

De lo más barato a lo más caro. Para cuando sepas qué archivos se llevan la mayor parte:

1. **Lo que ya ha costado aquí**, por check:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" stats --project <REPO>
   ```

   `minutes` es el total de las dos últimas semanas. `flaky`, las veces que un check falló y luego pasó con el mismo código.
2. **Los registros del CI**: `gh run list --limit 20` y `gh run view <id> --log` de una ejecución completa. Los tiempos por archivo suelen estar ahí.
3. **Una ejecución en local**, solo sin cola en marcha y solo de la suite que más pesa. Pide el informe en JSON (`--reporter=json --outputFile=<TESTS_DIR>/run.json` en Vitest, `--json --outputFile=…` en Jest, `--reporter=json` con `PLAYWRIGHT_JSON_OUTPUT_NAME` en Playwright) y léelo así:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/test-report.mjs" <TESTS_DIR>/run.json
   ```

   Si va a tardar más de 10 minutos, pregunta antes.

**El tiempo es minutos por las veces que se lanza.** Un test de 30 segundos que corre en cada ronda pesa más que uno de 5 minutos que corre al publicar. Mira también qué levanta cada suite: navegadores, bases de datos, contenedores. La memoria se paga aunque el test sea corto.

**Qué parte de una tarea es cada nivel.** Si los unitarios son el 2 % del tiempo, borrarlos no ahorra nada: dilo y no los propongas por lentos.

**Cómo se lanza, antes que qué borrar.** Una suite en serie puede bajar varias veces de tiempo sin quitar un test: en grupos a la vez (`--shard`), cada uno con su base de datos y sus servicios, o sin aislar cada archivo (`--no-isolate` en Vitest) si lo que pesa es cargarlos. Mira aparte cuánto es cargar y cuánto ejecutar. Vale solo si salen los mismos tests, con los mismos resultados, y si la memoria del ordenador lo aguanta. Con eso resuelto, vuelve a calcular qué compensa borrar.

`test-report.mjs` suma los tiempos: con varios a la vez, no es lo que esperas delante del reloj. Un archivo sin medir se dice, no se supone rápido.

### Inestables

Los que digan `flaky` en `stats` o los reintentos del CI. Si hace falta confirmarlo, lanza solo esos archivos 5 veces, con un informe cada una, y pásaselos todos a `test-report.mjs`: `unstable` son los que cambian de resultado. Que salga bien 5 veces no demuestra que sea estable.

Si hay registros de fallos pasados, repártelos en cuatro: encontró un fallo que nadie esperaba, estaba escrito antes que el código, el test estaba mal, o pasó al repetirlo. Solo lo primero dice que el test ha servido. Que nunca haya fallado no demuestra que sobre: eso lo dicen las roturas.

### Mantenimiento

```bash
git log --since='1 year ago' --format='%h %s' -- <archivo de test>
git grep -cE '(vi|jest)\.(mock|spyOn|fn)\(' -- '*.test.*' '*.spec.*'
```

Si un cambio del código obliga a tocar el test y casi siempre lo que se cambia es el valor esperado, como al regenerar un snapshot, el test no vigila nada: copia lo que hay. Uno que nació de un bug tiene un motivo: búscalo antes de tocarlo.

## 4. Buscar

En las zonas elegidas, en los archivos que más pesan y en los que fallan sin motivo:

| Señal | Qué se suele poder hacer |
|-------|--------------------------|
| El mismo caso probado en dos niveles, como una función y otra vez en el navegador | **Migrar**: todos los casos en el rápido y uno en el lento |
| Varios tests con la misma preparación, cada uno con una comprobación | **Combinar** en uno, o en una tabla de casos |
| Un barrido de muchos valores que recorren el mismo camino | **Simplificar**: los límites y uno normal |
| Una comparación exhaustiva: cada píxel, cada fila | **Simplificar**: una muestra fija, siempre la misma |
| Mira cómo está hecho: llamadas internas, orden, estado privado, el texto del código, un snapshot enorme | **Simplificar**: comprobar el resultado que ve quien lo usa |
| Más mocks que comprobaciones, o el mock contesta justo lo que se comprueba | **Migrar** a uno con las piezas reales, o **eliminar** |
| Preparación larga que hay que tocar con cada cambio | **Simplificar**: datos con valores por defecto, y en el test solo lo que importa |
| Mide tiempo de reloj con un límite justo | Medir trabajo (consultas, llamadas) o sacarlo a una suite que se lanza a mano |
| Esperas fijas, o levantar algo pesado en cada test | Esperar a la condición. Levantarlo una vez por archivo |
| Se lanza aunque no se toque lo que prueba | Lanzarlo solo cuando cambie esa parte, o marcarlo como lento |
| Comparte datos con otro archivo, o solo pasa en cierto orden | **Simplificar**: cada archivo crea los suyos. Sin eso no se puede lanzar en grupos |
| Lleva tiempo saltado (`.skip`, `.todo`) | Si el fallo sigue ahí e importa, marcarlo como fallo esperado (`test.fails` en Vitest, `test.failing` en Jest, `test.fail` en Playwright): avisa cuando ya pasa. Si no, **eliminar** |
| El valor esperado sale del propio código, no de una regla: calculado con la misma función o copiado de su salida | **Simplificar**: escribir a mano el resultado que pide la regla. Si no hay regla, **eliminar** |
| Comprueba el framework, una constante o el propio mock | **Eliminar**, y con él el código que solo existía para el test |

**Y al revés: lo que falta.** Para cada comportamiento de "Qué importa", di qué test se enteraría si se rompe. Si no hay ninguno, es un hueco. Empieza por los archivos con arreglos (paso 2) que ningún test ejecuta: ahí ya se ha roto algo sin que nadie se enterara.

No propongas tocar un test de seguridad, permisos, dinero o pérdida de datos solo porque es lento. Un test que nació de un bug solo se quita si otro cubre ese mismo caso.

## 5. Demostrar

Los candidatos a eliminar, combinar, simplificar o migrar, y los huecos, se comprueban rompiendo el código. Lee cómo:

```bash
cat "${CLAUDE_SKILL_DIR}/mutation.md"
```

Se hace en `COPY`, una copia desechable: `git worktree add --detach .claude/worktrees/tests-<fecha> origin/<BASE>`, con las dependencias instaladas y sin copiar un `.env` que apunte a datos del usuario.

- **Lo que solo detecta el candidato es lo que se pierde.** Apúntalo con palabras del producto.
- **Un hueco se demuestra igual:** rompe ese comportamiento y comprueba que todo sigue en verde.
- Lo que no puedas probar así se dice: "sin demostrar". No lo propongas para eliminar ni combinar, solo para mover o lanzar en otro momento. Si aun así el usuario quiere quitar uno lento, propón dejarlo un mes solo antes de publicar, con fecha para borrarlo si no ha encontrado nada.
- **Que otro test pase por las mismas líneas no lo hace repetido.** La cobertura da candidatos, nunca la respuesta.
- **Lo que se queda tiene que pasar sin lo que se va**: a veces un test prepara algo que otro usa sin decirlo.

Al terminar, borra la copia si no hay nada que guardar: es tuya y no tiene commits.

## 6. Enseñar

Guarda en `<TESTS_DIR>/<fecha>/inventory.md` la tabla completa: archivo, nivel, segundos, qué protege, veredicto (**mantener**, **eliminar**, **combinar**, **simplificar**, **migrar** o **sin mirar**) y por qué. Si dentro de un archivo hay tests con veredictos distintos, una línea por test. Un archivo que no has abierto es "sin mirar", nunca "mantener".

En el chat, 7 propuestas como mucho y 3 huecos. Ordena por lo que se gana frente a lo que cuesta y lo que arriesga: primero lo que ahorra en cada tarea y se cambia en un rato. Termina el turno con esto:

```
## Tests de <proyecto>

<cómo está en general y dónde se va el tiempo, en una o dos frases y con números>

**1. <Qué hace el test, en palabras del producto>** · <ahorro: "de 7 min a 40 s, en cada tarea"> · cuesta <poco | medio | mucho>
`<ruta>`
→ <eliminar | combinar | simplificar | migrar | lanzar en otro momento>: <qué quedaría>
Deja de cubrirse: <qué, o "nada: lo detecta <otro test>">

**Importante y sin proteger:**
**8. <qué se podría romper sin que nadie se entere>** — <qué test haría falta, y a qué nivel>

**Fallan sin motivo:** <los inestables, con cuántas veces y la causa, o quita la línea>
**No lo toco:** <lo lento que sí merece la pena, y por qué>
**Sin demostrar:** <o quita la línea>
**Sin mirar:** <zonas pendientes, por orden>
**De dónde salen los tiempos:** <este ordenador, el CI, de qué fecha>
**Inventario completo:** <ruta>

¿Cuáles paso a tareas? Dime los números, y qué descartas y por qué.
```

Si lo que pesa no son los tests, sino cómo o cuántas veces se lanzan, dilo primero, con el tiempo medido de las dos formas si lo tienes. Lanzarla en grupos es una propuesta más, con su tarea. Si son las veces, la solución es marcar esa suite como lenta en `## Implementación`, para que se pase una vez al final, o ajustar `## CI`. Propón la frase. No la escribas sin su sí.

Si no hay nada que valga la pena, dilo así y no rellenes.

## 7. Crear las tareas

Solo las que diga. Con sus números basta. Son de tipo Técnica, y junta en una las del mismo archivo. Lee la plantilla:

```bash
cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md"
```

El cuerpo dice qué test, cuánto tarda, qué queda en su lugar y qué deja de cubrirse. Uno de los criterios es la prueba: qué roturas del código tienen que seguir detectándose, y con qué test. En un hueco, qué rotura tiene que empezar a detectarse. Escribe las roturas enteras, con archivo y cambio: quien lo haga no verá esta conversación. Si el mismo defecto se repite en muchos archivos, propón además una regla de lint o un check que lo impida: si no, vuelve.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type technical --title '<título>' --label 'type:technical' --data '{"source":"tests"}' <<'EOF'
<cuerpo>
EOF
```

`## Tareas` del proyecto manda en etiquetas e idioma. Añade `--create-label` si la etiqueta no existe.

Actualiza `history.md` en `TESTS_DIR`: fecha, zonas miradas, tiempos medidos, tareas creadas y lo descartado con su motivo. Termina con los enlaces y di que, con la PR hecha, `/factory:audit-tests check <PR>` compara el antes y el después.

## Comprobar un cambio

`check <PR o rama>`: ¿se ha perdido protección con este cambio de tests? Vale para cualquiera, venga o no de una auditoría. Prepárate como en el paso 1, con la misma regla de la cola.

1. **Dos copias desechables**: el commit común con la rama principal (`git merge-base`) es el antes, y el último commit del cambio, el después. Trae la rama antes con `git fetch`. En una PR, `gh pr view <n> --json headRefOid,baseRefName` da el commit y la rama principal.
2. **Las mismas roturas en las dos.** Muta el código que protegían los tests que han cambiado, con el método de `mutation.md`, la misma configuración y un informe por copia. Después:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/mutation-report.mjs" compare <antes.json> <después.json>
   ```

   `lost` es lo que antes se detectaba y ahora no. Si el cambio toca también ese código, el script no puede comparar: repite a mano en las dos copias las roturas de lo que sigue igual, o las de `breaks.md` si las hay.
3. **El tiempo**, con los mismos archivos, el mismo ordenador y nada más en marcha: `test-report.mjs` de cada copia.

```
## Antes y después: <PR o rama>

<Se mantiene la protección | Se pierde: <qué, en palabras del producto>>

| | Antes | Después |
|---|---|---|
| Tests | <n> | <n> |
| Segundos | <n> | <n> |
| Roturas detectadas | <n> de <n> | <n> de <n> |

**Se pierde:** <cada una, si importa y qué test la devolvería, o quita la línea>
**Ahora se detecta:** <o quita la línea>
**Sin comprobar:** <lo que no se ha podido romper, o quita la línea>
```

Separa lo que se pierde de verdad de lo que da igual, y dilo. No comentes en la PR: se lo cuentas aquí al usuario. Apunta el resultado en `history.md` y borra las dos copias.

## Reglas

- **No borres, cambies ni saltes ningún test del proyecto.** Aquí solo se propone.
- **No pongas como objetivo un porcentaje**, ni de cobertura ni de mutaciones: se consigue escribiendo tests que no sirven.
- **No añadas dependencias al proyecto.** Stryker se queda en la copia. Si quiere tenerlo, es otra tarea.
- **No subas un límite de tiempo para callar un test inestable.** Di por qué falla.
- **No toques el CI.** Si se puede ahorrar ahí, dilo y propón `/factory:init`.
- **Si falla un registro, sigue** y dilo en una línea.
