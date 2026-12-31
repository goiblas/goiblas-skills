# Cerrar

La PR está fusionada o cerrada. Queda dejar el ordenador como si no hubiera pasado nada.

**Antes**, para lo que siga en marcha de esta sesión, también lo que levantaran los agentes:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/apps.mjs" stop --session "${CLAUDE_SESSION_ID}"
```

## 1. Limpiar

**Lo del proyecto, primero.** Si `## Al fusionar` tiene pasos para antes de limpiar, ejecútalos ahora: parar servicios, borrar la base de datos del worktree. Después ya no se puede, porque sus datos están en el `.env` que se borra. Si alguno falla, no limpies: dilo. Hazlo también en la copia del revisor, `.claude/worktrees/review-<PR>`, si le preparaste su propia base de datos o servicios.

Si no los tiene pero el worktree lleva cosas propias (su base de datos, sus contenedores, sus puertos), busca cómo se limpian en las reglas y los scripts del proyecto. Si no lo dice, déjalo en el resumen con el nombre de lo que queda huérfano.

Después, desde la carpeta de la sesión:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/close.mjs" clean --repo <REPO> --pr <PR>
```

Actualiza la rama base en local, borra la copia del revisor y las carpetas de la PR, y borra la rama local si está fusionada. Lo que tenga cambios sin commitear, commits sin subir o procesos en marcha no lo toca, y lo dice en `problems`. No lo arregles a la fuerza: cuéntalo.

Devuelve `base`, la carpeta con la rama base; `baseUpdated`, si está al día; y `from` y `to`, los commits entre los que ha avanzado. Trabaja desde ahí el resto del cierre: la de antes puede haberse borrado. Si `base` es `null`, la carpeta principal está en otra rama: no la cambies, sáltate el paso 2, dilo y usa la carpeta principal como `<base>` en el 3.

## 2. Ponerse al día

En `base`, los demás comandos de `## Al fusionar` del proyecto, en su orden. Sus reglas (`CLAUDE.md`, `AGENTS.md`) mandan sobre lo que sigue. Si `baseUpdated` es `false`, no hagas este paso y dilo.

Puede haber otra sesión cerrando su PR en la misma carpeta. Lanza por aquí cada comando que cambie algo en `base`, para que esperen su turno:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/lock.mjs" <REPO> -- pnpm run setup
```

Sin esa sección, solo lo que ha cambiado (`git diff --name-only <from> <to>`), con los scripts del propio proyecto:

- **Ha cambiado el lockfile** → instala con él, sin modificarlo.
- **Hay migraciones nuevas** → aplica las pendientes.
- **Ha cambiado algo que genera código**, como el esquema del ORM → regenera.

Al final, propón en el resumen la sección `## Al fusionar` que habría evitado tener que deducirlo. No la escribas.

**Las migraciones:**

- **Solo contra la base de datos local.** Comprueba antes a qué servidor apunta la conexión, sin enseñar sus claves. Si no es este ordenador, o no lo sabes, no las lances y dilo.
- **Solo comandos que apliquen lo pendiente**, como `prisma migrate deploy`. Nunca los que pueden recrear la base o proponerlo: `prisma migrate reset`, `prisma migrate dev`, `prisma db push`.
- **Lee antes las pendientes,** también si las lanza un comando del proyecto. Si alguna borra o reescribe datos (`DROP`, `DELETE`, `TRUNCATE`, `UPDATE`), o el estado no cuadra con el historial, no la apliques: di qué cambia y pide el sí. No lo arregles tú.

Lo que falle aquí no se reintenta a la fuerza: va en "Local", con el comando para seguir a mano.

## 3. Lo que queda para después

Solo si la PR se ha fusionado y `review.json` tiene `followups`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" add --file "<REVIEW_DIR>/review.json" --cwd "<base>" --deploy '{"kind":"github"}'
```

Las apunta en el temporizador del Mac, que abre una sesión nueva cuando toca. `--cwd` es una carpeta que siga existiendo después de limpiar, nunca la de la PR. `--deploy` sale de la sección `## Despliegue` del proyecto:

| El proyecto dice | `--deploy` |
|------------------|------------|
| Nada, o Vercel, Railway o GitHub Actions con `environment` | `{"kind":"github"}` |
| El nombre del entorno | `{"kind":"github","environment":"<nombre exacto>"}` |
| Un comando que acaba bien cuando ya está desplegado | `{"kind":"command","command":"<comando>"}`. Recibe el commit en `FACTORY_SHA` |
| Que no se despliega | `{"kind":"merge"}`: el tiempo cuenta desde que se fusiona |

Si sale con código 2, el temporizador no está instalado. No lo instales: di que las revisiones quedan solo en la PR y que se activa con `/factory:followup install`.

## 4. Despedirse y cerrar la sesión

**La despedida y el comando van en el mismo mensaje:** escribe el texto entero y, justo debajo y sin terminar el turno, lanza `close.mjs session`. Un mensaje solo con la despedida termina el turno, y la sesión se queda abierta para siempre.

```
## PR #<N>: fusionada | cerrada

<una frase con qué cambia>
<url>

**Fallos arreglados:** <n> · **Simplificado:** <qué, o "nada">
**Tareas creadas:** <enlaces, o "ninguna">
**Para después:** <revisiones futuras, o "nada">
**Local:** <al día | qué ha quedado sin limpiar y por qué>
```

El comando, si `problems` está vacío, el paso 2 ha ido bien y no hay nada que el usuario tenga que contestar:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/close.mjs" session --session "${CLAUDE_SESSION_ID}" --repo <REPO> --pr <PR> --data '{"install":"done","migrations":"none","problems":0}'
```

`install` y `migrations` son `done`, `none` (no hacía falta), `skipped` (no te has atrevido) o `failed`. `problems` es cuántas cosas han quedado sin limpiar.

**Si no se cumple algo de eso,** lánzalo igual, también en ese mismo mensaje, con `--keep`: apunta cómo ha ido y deja la sesión abierta.

Dentro de Herdr, cierra el panel unos segundos después, y con él esta sesión de Claude. Fuera de Herdr solo lo apunta. Se puede volver a abrir con `claude --resume`.

No escribas nada más después.
