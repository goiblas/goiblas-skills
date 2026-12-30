---
name: followup
description: >-
  Hace una revisión que tenía que esperar a que una PR estuviera en producción: rendimiento, errores nuevos, un trabajo programado. La abre sola el temporizador del Mac cuando toca. Comenta el resultado en la PR, crea una tarea si algo va mal y cierra la sesión de Herdr si todo va bien. Haber lanzado factory:review es el permiso para esas tres cosas. También instala y quita el temporizador y enseña lo pendiente.
argument-hint: "[id | list | cancel <id> | install | uninstall]"
disable-model-invocation: true
allowed-tools:
  - Bash(gh pr view *)
  - Bash(gh issue list *)
  - Bash(gh issue view *)
  - Bash(gh run view *)
  - Bash(gh run list *)
  - Bash(git log *)
  - Bash(git show *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" list)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" start *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" finish *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" *)
---

# Followup

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`

- **Nada o `list`** → `node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" list` y enséñalo en una tabla corta.
- **`cancel <id>`, `install`, `uninstall`** → el mismo script con ese argumento. `install` crea un LaunchAgent que se ejecuta cada 5 minutos: que lo haya escrito el usuario es el permiso. Di qué ha creado y cómo se quita.
- **Un id** → sigue aquí.

Lo normal es que nadie esté delante. No preguntes: comprueba, deja el resultado escrito y termina.

## 1. Leer

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" start <id> --session "${CLAUDE_SESSION_ID}"
```

Devuelve qué mirar (`title` y `check`), la PR, el commit, cuándo se desplegó y qué hora es. Lee la PR y la sección `## Despliegue` del `CLAUDE.md` o del `AGENTS.md`, que puede decir dónde están los logs o las métricas.

Si han pasado horas de más porque el Mac estaba dormido, piensa si la comprobación aún dice algo. Si no, es `inconclusive`.

## 2. Comprobar

Haz lo que dice `check`, con las herramientas que ya haya: `curl`, Playwright, `gh`, la CLI del proveedor o un conector.

- **Producción solo se mira.** No envíes formularios, no escribas datos, no lances carga y no cambies configuración.
- **Mide más de una vez.** Un número suelto no demuestra nada: tres medidas y la mediana.
- **Compara con lo de antes** cuando se pueda: el valor que da la PR, o los errores de antes del despliegue.
- **Comprueba que lo causa esta PR** antes de decirlo. Puede haber otros cambios desplegados después.

## 3. Resultado

| `outcome` | Cuándo |
|-----------|--------|
| `ok` | Lo has comprobado y va bien |
| `problem` | Va mal y puedes demostrarlo |
| `inconclusive` | No has podido comprobarlo. Falta un acceso, no hay tráfico o los números no son claros |

"No he visto nada raro" sin haber podido mirar es `inconclusive`, no `ok`.

**Con `problem`,** busca si ya hay tarea con `gh issue list -R <REPO> --state open --search "<1 o 2 palabras>"`. Si no, créala, con lo medido, cómo repetirlo y un criterio. `--type` es `performance` o `bug`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type performance --title '<qué va mal>' --label '<etiqueta del tipo>' --data '{"source":"followup"}' <<'EOF'
<cuerpo>
EOF
```

La etiqueta es `type:performance` o `type:bug`, salvo que `## Tareas` del proyecto diga otra. Añade `--create-label` si no existe. No lo arregles ni reviertas nada. En un repo público, un fallo de seguridad no va a una tarea ni a la PR: déjalo solo en el chat y di en el resumen que hay algo que mirar aquí.

**Siempre,** cierra con el resumen, en dos o tres frases y con números. Se publica en la PR, así que sin claves ni datos personales:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" finish <id> --session "${CLAUDE_SESSION_ID}" --outcome ok --close <<'EOF'
**Revisión tras el despliegue: <title>**

<qué has medido, cuánto da y si está bien>
EOF
```

Con tarea creada, añade `--task <número>`. Con `ok`, `--close` cierra el panel de Herdr unos segundos después, y es lo último que haces. Con lo demás la sesión se queda abierta para el usuario: escribe el mismo resumen en el chat y qué necesitas de él.
