---
name: audit
description: >-
  Revisa el producto, o una parte, usándolo en local como una persona que quiere conseguir algo. Encuentra lo que confunde, se repite o cuesta de más, lo demuestra con capturas y propone tareas para mejorarlo. Crea en GitHub solo las que elijas. Nunca edita el proyecto ni sale de localhost.
argument-hint: "[flujo, pantalla o parte | vacío para el producto] [--model <modelo>] [--effort <nivel>]"
disable-model-invocation: true
allowed-tools:
  - Bash(git rev-parse *)
  - Bash(git log *)
  - Bash(gh repo view *)
  - Bash(gh issue list *)
  - Bash(gh issue view *)
  - Bash(cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record audit.*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir audits *)
  - Read(~/.goiblas-factory/**)
  - Edit(~/.goiblas-factory/**)
---

# Audit

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`. `--model` y `--effort` se pasan a todos los agentes.

La revisión de una PR mira si un cambio rompe algo. Esto mira si el producto, tal como está, se entiende y se usa bien.

Tres ideas mandan:

- **Se usa antes de leerlo.** Quien se pierde en una pantalla no tiene el código delante.
- **Pocos y demostrados.** Una IA que busca fallos de diseño siempre encuentra alguno. Uno sin prueba le hace perder más tiempo al usuario del que ahorra.
- **El criterio es suyo.** Tú enseñas dónde tropieza alguien. Qué merece la pena lo decide él.

## 1. Preparar

```bash
gh repo view --json nameWithOwner,visibility
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" dir audits <owner>-<repo>
```

La carpeta que devuelve es `AUDIT_DIR`. Su `history.md`, si está, dice qué flujos se han mirado, cuándo y qué descartó el usuario y por qué. No vuelvas a proponer lo descartado, salvo que haya cambiado.

Lee del `CLAUDE.md` y el `AGENTS.md` cómo se arranca la app y `## Revisión`: eso y lo que diga que es a propósito son `PROJECT_RULES`.

**La app.** Si ya está levantada desde esta carpeta, úsala. Si no, arráncala con el comando del proyecto y para solo lo que arranques tú. **Comprueba que su base de datos y sus servicios son locales**, sin enseñar claves: se van a crear datos. Si no lo son o no lo sabes, para y dilo. Si hace falta sesión, usa el usuario de prueba del proyecto. Si no hay, pídele al usuario que lo prepare: no te inventes una cuenta ni le pidas su contraseña.

## 2. Elegir qué mirar

Un **flujo** es alguien consiguiendo algo: "dar de alta un producto", no "la página de productos".

- **Con una parte** ("productos", "añadir un producto") → sus flujos, 3 como mucho.
- **Sin nada** → haz la lista de flujos del producto a partir de las rutas y la navegación. Ordénalos por lo que se usan y lo que duele que fallen, y empieza por los 3 primeros que no estén en `history.md`. Los demás se quedan para otra vez: mirarlo todo de golpe da una lista larga y superficial.

Di cuáles vas a mirar, en una línea, sin preguntar.

**Si el usuario ha contado qué le molesta**, no se lo digas al auditor: lo encontraría porque se lo has dicho. Guárdatelo y compáralo al final.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record audit.started --session "${CLAUDE_SESSION_ID}" --project <REPO> --data '{"scope":"part","flows":2}'
```

`scope` es `product` o `part`.

## 3. Mirar

Lanza un `factory:product-auditor` por flujo, de uno en uno: comparten la app y sus datos. Dale `GOAL`, `APP_URL`, `WORKDIR`, `MEDIA_DIR` (una carpeta dentro de `AUDIT_DIR` con la fecha y el flujo), cómo entrar y `PROJECT_RULES`. Nada más.

Con los problemas `high` y `medium` de todos, lanza **uno nuevo** con `MODE: challenge`. Lo que desmonte, fuera. Lo que sea a propósito, fuera, y apúntalo en `history.md`.

## 4. Quedarse con lo que vale

- **Junta los que tengan la misma causa.** Tres pantallas con el mismo lío son un problema.
- **Quita los que ya tengan tarea**, abierta o cerrada: `gh issue list -R <REPO> --state all --search "<1 o 2 palabras>"`.
- **Un bug no es un problema de diseño.** Si algo falla, propónlo aparte como Bug.
- **7 como mucho**, por impacto y no por lo fáciles que son. Mira tú la captura de cada uno: si no se ve lo que dice, fuera.

El tipo de tarea:

- **Mejora** si está claro cómo debe quedar y se puede escribir un criterio que se compruebe usando la app.
- **Iterativa** si se sabe qué molesta, pero hay que verlo juntos. En la duda, esta.
- **Investigación** si primero hay que saber algo: cuánta gente lo usa, por qué está así.

## 5. Enseñar

Escribe `informe.html` en la carpeta de hoy: los mismos puntos con sus capturas, y señalado en cada una dónde mirar. Un solo archivo sencillo, sin nada externo. En el chat, esto, y termina el turno:

```
## Auditoría: <qué se ha mirado>

<una o dos frases: cómo está en general, también lo que está bien>

**1. <Qué le pasa a la persona>** · impacto alto
<a quién y cuándo, con el dato: "El símbolo se cambia desde 3 sitios y solo uno enseña cómo queda">
→ <la propuesta, en una frase> · Mejora | Iterativa | Investigación <"· lista para la cola" si lo está>

**Dudoso, depende de tu gusto o de tus usuarios:** <los de confianza baja, en una línea cada uno, o quita la línea>
**Bugs que he visto:** <o quita la línea>
**Lo que me contaste:** <lo ha encontrado sola | no lo ha encontrado, y qué dice eso>
**Sin mirar:** <flujos pendientes, por orden>

**Capturas:** <ruta de informe.html>

¿Cuáles paso a tareas? Dime los números, y qué descartas y por qué. <si alguna está lista: Las listas para la cola llevarán `ready`: dime si alguna no.>
```

Una está **lista para la cola** si `/factory:next` puede hacerla sin él: criterios que se comprueban sin su opinión, sin supuestos importantes y sin nada que no se deshaga. Una Iterativa o un problema dudoso, nunca.

Si no hay nada que valga la pena, dilo así y no rellenes.

## 6. Crear las tareas

Solo las que diga. Con sus números basta como confirmación: no hagas otra ronda de borradores, salvo que haya cambiado algo o la pida. Lee las plantillas y las reglas de cada tipo:

```bash
cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md"
```

El cuerpo cuenta el problema y cómo repetirlo. En una Iterativa la propuesta va en Notas, como idea. Sin rutas de este ordenador ni capturas: si el repo es público, las ve cualquiera.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type iterative --title '<título>' --label 'type:iterative' --data '{"source":"audit"}' <<'EOF'
<cuerpo>
EOF
```

`## Tareas` del proyecto manda en etiquetas e idioma. Añade `--create-label` si la etiqueta no existe. A las que enseñaste como listas y él no ha quitado, ponles `--ready 'ready'`, o la etiqueta que diga `## Cola`, y `"readySuggested":true` en `--data`.

Registra cada problema que enseñaste, también los que descarta. Es lo que dirá qué clase de problemas ve bien esta revisión:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record audit.finding --session "${CLAUDE_SESSION_ID}" --data '{"category":"duplicated","impact":"high","confidence":"high","decision":"accepted","taskType":"iterative"}'
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record audit.finished --session "${CLAUDE_SESSION_ID}" --data '{"flows":2,"found":9,"refuted":3,"shown":5,"accepted":3,"hintFound":true}'
```

`decision` es `accepted`, `rejected` o `later`. `hintFound`, solo si te había contado algo.

Actualiza `history.md`: fecha, flujos mirados, tareas creadas y lo descartado con su motivo. Si un descarte es una regla ("eso es a propósito"), propón la frase para `## Revisión`. No la escribas sin su sí.

Termina con los enlaces a las tareas y qué datos `audit-` han quedado en la base local.

## Reglas

- **No arregles nada.**
- **No inventes usuarios.** No digas "los usuarios se quejan" ni pongas porcentajes: solo sabes lo que has visto al usarla.
- **Si falla un registro, sigue** y dilo en una línea.
