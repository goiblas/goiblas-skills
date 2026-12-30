---
name: tests
description: >-
  Busca en cualquier proyecto los tests que más tardan, los que repiten lo que ya comprueba otro y los que fallan sin motivo. Demuestra cuáles sobran, dice qué dejaría de cubrirse y propone acortarlos, moverlos o quitarlos. Nunca borra ni cambia un test: crea en GitHub solo las tareas que elijas.
argument-hint: "[parte o suite | vacío para todo el proyecto]"
disable-model-invocation: true
allowed-tools:
  - Bash(git rev-parse *)
  - Bash(git ls-files *)
  - Bash(git log *)
  - Bash(git status *)
  - Bash(git fetch *)
  - Bash(git worktree list *)
  - Bash(git worktree add --detach *)
  - Bash(gh repo view *)
  - Bash(gh run list *)
  - Bash(gh run view *)
  - Bash(gh issue list *)
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" stats *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/test-report.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" status)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir tests *)
  - Read(~/.goiblas-factory/**)
  - Edit(~/.goiblas-factory/**)
---

# Tests

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`

Buscas dónde se va el tiempo de los tests y qué se puede recortar sin quedarse a ciegas: medir → buscar → demostrar → enseñar → crear las tareas que elija el usuario.

Tres ideas mandan:

- **Primero el tiempo.** Quitar cien tests de un milisegundo no ahorra nada. Mira solo lo que pesa.
- **Que sobra se demuestra.** Un test sobra si, al romper lo que comprueba, otro se entera. Que se parezcan no basta.
- **Quitarlo es lo último.** Antes: acortarlo, bajarlo a un nivel más rápido o lanzarlo en otro momento.

## 1. Preparar

```bash
gh repo view --json nameWithOwner,defaultBranchRef
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir tests <owner>-<repo>
node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" status
```

La segunda devuelve `TESTS_DIR`. Su `history.md`, si está, dice qué se propuso y qué descartó el usuario y por qué. No lo repitas, salvo que haya cambiado.

**Si hay una cola en marcha, en este proyecto o en otro, no lances suites aquí**: ralentizan las tareas y las medidas salen mal. Usa los datos que ya hay y dilo.

Lee en el `CLAUDE.md` y el `AGENTS.md` cómo se lanzan los tests, cuáles son lentos y `## CI`.

## 2. Medir

De lo más barato a lo más caro. Para cuando sepas qué ficheros se llevan la mayor parte del tiempo:

1. **Lo que ya ha costado aquí**, por check:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" stats --project <REPO>
   ```

   `minutes` es el total de las dos últimas semanas. `flaky`, las veces que un check falló y luego pasó con el mismo código.
2. **Los registros del CI**: `gh run list --limit 20` y `gh run view <id> --log` de una ejecución completa. Los tiempos por fichero suelen estar ahí.
3. **Una ejecución en local**, solo sin cola en marcha y solo de la suite que más pesa. Pide el informe en JSON (`--reporter=json --outputFile=<TESTS_DIR>/run.json` en Vitest, `--json --outputFile=…` en Jest, `--reporter=json` con `PLAYWRIGHT_JSON_OUTPUT_NAME` en Playwright) y léelo así:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/test-report.mjs" <TESTS_DIR>/run.json
   ```

   Si va a tardar más de 10 minutos, pregunta antes.

**El tiempo es minutos por las veces que se lanza.** Un test de 30 segundos que corre en cada ronda pesa más que uno de 5 minutos que corre al publicar.

## 3. Buscar

En los ficheros que más pesan, y en los que fallan sin motivo:

| Señal | Qué se suele poder hacer |
|-------|--------------------------|
| El mismo caso probado en dos niveles, como una función y otra vez en el navegador | Dejar todos los casos en el rápido y uno en el lento |
| Un barrido de muchos valores que recorren el mismo camino | Dejar los límites y uno normal |
| Una comparación exhaustiva: cada píxel, cada fila | Comprobar una muestra fija, siempre la misma |
| Mide tiempo de reloj con un límite justo | Medir trabajo (consultas, llamadas) o sacarlo a una suite que se lanza a mano |
| Esperas fijas, o levantar algo pesado en cada test | Esperar a la condición. Levantarlo una vez por fichero |
| Se lanza aunque no se toque lo que prueba | Lanzarlo solo cuando cambie esa parte, o marcarlo como lento |
| Comprueba el framework, una constante o el propio mock | Quitarlo |

No propongas tocar un test de seguridad, permisos, dinero o pérdida de datos solo porque es lento. Un test que nació de un bug (míralo con `git log`) solo se quita si otro cubre ese mismo caso.

## 4. Demostrar

Cada candidato a quitar o recortar pasa esta prueba en una copia desechable, nunca en la carpeta del usuario: `git worktree add --detach .claude/worktrees/tests-<fecha> origin/<BASE>`, con las dependencias instaladas y sin copiar un `.env` que apunte a datos del usuario.

1. Rompe el código que el test comprueba, de 2 a 4 formas distintas y creíbles.
2. Lanza el test: tiene que fallar. Si no falla con ninguna, no comprueba nada.
3. Lanza sin él los que se quedarían, o la versión corta. Si detectan la misma rotura, está cubierto.
4. **Lo que solo detecta el candidato es lo que se pierde.** Apúntalo con palabras del producto.
5. Deja el código como estaba antes de seguir.

Lo que no puedas probar así se dice: "sin demostrar". No lo propongas para quitar, solo para acortar o mover.

Al terminar, borra la copia si no hay nada que guardar: es tuya y no tiene commits.

## 5. Enseñar

7 como mucho, por tiempo ahorrado. Termina el turno con esto:

```
## Tests de <proyecto>

<dónde se va el tiempo, en una o dos frases y con números>

**1. <Qué hace el test, en palabras del producto>** · <ahorro: "de 7 min a 40 s, en cada tarea">
`<ruta>`
→ <acortar | mover | lanzar en otro momento | quitar>: <qué quedaría>
Deja de cubrirse: <qué, o "nada: lo detecta <otro test>">

**Fallan sin motivo:** <los inestables, con cuántas veces y la causa, o quita la línea>
**No lo toco:** <lo lento que sí merece la pena, y por qué>
**Sin demostrar:** <o quita la línea>
**De dónde salen los tiempos:** <este ordenador, el CI, de qué fecha>

¿Cuáles paso a tareas? Dime los números, y qué descartas y por qué.
```

Si lo que pesa no son los tests, sino cuántas veces se lanzan, dilo primero. La solución entonces es marcar esa suite como lenta en `## Implementación`, para que se pase una vez al final, o ajustar `## CI`. Propón la frase. No la escribas sin su sí.

Si no hay nada que valga la pena, dilo así y no rellenes.

## 6. Crear las tareas

Solo las que diga. Con sus números basta. Son de tipo Técnica, y junta en una las del mismo fichero. Lee la plantilla:

```bash
cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md"
```

El cuerpo dice qué test, cuánto tarda, qué queda en su lugar y qué deja de cubrirse. Uno de los criterios es la prueba: qué rotura del código tiene que seguir detectándose, y con qué test.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type technical --title '<título>' --label 'type:technical' --data '{"source":"tests"}' <<'EOF'
<cuerpo>
EOF
```

`## Tareas` del proyecto manda en etiquetas e idioma. Añade `--create-label` si la etiqueta no existe.

Actualiza `history.md` en `TESTS_DIR`: fecha, tiempos medidos, tareas creadas y lo descartado con su motivo. Termina con los enlaces.

## Reglas

- **No borres, cambies ni saltes ningún test del proyecto.** Aquí solo se propone.
- **No subas un límite de tiempo para callar un test inestable.** Di por qué falla.
- **No toques el CI.** Si se puede ahorrar ahí, dilo y propón `/factory:init`.
- **Si falla un registro, sigue** y dilo en una línea.
