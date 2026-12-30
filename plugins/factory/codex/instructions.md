# Factory en Codex

Las skills de este plugin están escritas para Claude Code. En Codex valen igual, con estas equivalencias. Mandan sobre lo que diga la skill cuando nombre una herramienta que no tienes. Todo lo demás, sobre todo cuándo pedir permiso, se cumple tal cual.

## No te saltes pasos

Cada bloque de comandos de la skill es un paso obligatorio, también con una tarea pequeña, sin GitHub o sin issue. Los que no cambian el código son los que más se olvidan:

- **Los registros de `event.mjs`.** El de inicio va antes de tocar nada. Sin él no se mide la tarea, y la cola cree que no ha arrancado.
- **La rama.** Nunca hagas commits en la rama por defecto, salvo que el usuario lo pida con esas palabras.
- **Los checks envueltos** con `checks.mjs run`, y `run.json` con `implement.mjs finish`.
- **Todos los agentes** que pida el camino, `plan-checker` incluido.

Antes de empezar, apunta en tu lista de pasos cada fase y cada registro. No termines con uno sin hacer: si no se puede, di cuál y por qué. Si un registro falla, sigue.

## Variables

En Codex llegan sin sustituir. Cámbialas tú en cada comando:

| En la skill | Aquí |
|-------------|------|
| `${CLAUDE_PLUGIN_ROOT}` | La ruta absoluta de la carpeta que contiene `skills/` y este `codex/` |
| `${CLAUDE_SKILL_DIR}` | La carpeta del `SKILL.md` que estás siguiendo |
| `${CLAUDE_SESSION_ID}` | `$CODEX_THREAD_ID`, que ya existe en tu shell. Va entre comillas dobles |
| `$ARGUMENTS` | Lo que el usuario ha escrito detrás del nombre de la skill |

Al usuario nómbrale las skills como se lanzan aquí: `$factory:next`, no `/factory:next`. La cabecera `allowed-tools` no se aplica.

Las reglas del proyecto pueden estar en su `CLAUDE.md`, que Codex no carga solo: léelo si existe.

## Herramientas

| La skill dice | Haz esto |
|---------------|----------|
| `AskUserQuestion` | Pregunta en el chat, con las opciones numeradas y la recomendada primero, y termina el turno. Sin respuesta no hay permiso |
| Plan Mode y `ExitPlanMode` | Explora sin editar, enseña el plan en el chat, pide su sí y termina el turno. No edites nada hasta tenerlo |
| Lanzar un agente `factory:<tipo>`, `Agent` o un subagente | `codex.mjs agent`, abajo. No uses otra forma de lanzar agentes: sus tokens no se contarían |
| `SendMessage` a un agente | `codex.mjs agent` con `--resume <id>` |
| `TaskStop` | El `kill` que imprime el agente al empezar |
| `Workflow` | `codex.mjs workflow`, abajo |
| El workflow `deep-research` | Investígalo tú con la búsqueda web, contrastando varias fuentes |
| Un comando en segundo plano | Déjalo corriendo en su terminal y consúltalo con la espera más larga que admita. No termines el turno: aquí nadie te avisa al acabar |
| `panel.mjs`, o «ponlo en el panel» | Nada: no hay panel lateral. Si era algo que el usuario tiene que saber, dilo en el chat |
| `PushNotification` | Nada. En una cola, avisa ella |
| `claude --resume` | `codex resume` |

`--model` solo admite modelos de Codex. Cuando la skill proponga `sonnet`, `opus` u otro de Claude, no pases ninguno: el agente usa el de esta sesión. La prueba de Sonnet no se hace aquí.

## Agentes

Escribe su encargo en un archivo, en la carpeta de la ejecución o en una temporal, y lánzalo:

```bash
node "<plugin>/scripts/codex.mjs" agent <tipo> --cwd "<WORKDIR>" --file "<encargo.md>"
```

`<tipo>` es el nombre sin `factory:`, o `general` para uno sin instrucciones propias, como los de `iterate` o un `Explore`. A uno `general` dile que lea las reglas del proyecto y, si solo tiene que mirar, que no edite.

Imprime su id al empezar y su respuesta al acabar. Puede tardar muchos minutos: espera. Para seguir con el mismo, repite el comando con el encargo nuevo y `--resume <id>`. A uno que está trabajando no se le puede escribir: páralo y continúalo con el matiz.

## Workflows

Escribe su entrada en un JSON, en `RUN_DIR`, y lánzalo:

```bash
node "<plugin>/scripts/codex.mjs" workflow <build|plan-options> --file "<RUN_DIR>/build.json"
```

Es la misma entrada que pide la skill, con los mismos límites de rondas. Puede tardar horas. Al acabar dice en qué archivo está el resultado: léelo de ahí. Si se corta, repite el comando con `--resume`: los agentes que ya habían contestado no se repiten. El código 3 es que ha acabado sin poder seguir: el motivo está en el resultado.

## Sandbox

Codex trabaja encerrado. Pide directamente permiso para ejecutar fuera, sin probar antes dentro, en:

- `codex.mjs`: lanza otros Codex.
- Lo que escribe en git: `.git` es de solo lectura.
- `next.mjs`, `followup.mjs`, `close.mjs`, `apps.mjs`, `review.mjs publish` y todo lo que hable con Herdr o pare procesos.
- La app, su navegador y Docker.

`gh` y los demás scripts, solo si fallan dentro. En la justificación di qué paso de la skill es y qué permiso ha dado el usuario al lanzarla. Si te lo deniegan, no busques un rodeo: haz lo que diga la skill cuando ese paso falla, y cuéntalo.

## Cambia en cada skill

- **`review`, esperar la respuesta en la PR.** En lugar de `review.mjs watch`:

  ```bash
  node "<plugin>/scripts/codex.mjs" watch --file "<REVIEW_DIR>/review.json"
  ```

  Espera fuera y te escribe en esta sesión cuando el usuario conteste. Termina el turno. Si sale con código 2, no estás en la app de Herdr: dile que cuando conteste en la PR te escriba aquí «mira la PR».
- **`iterate`.** Mientras trabaja un agente, sigue en el turno y consúltalo. Lo que el usuario escriba entretanto te llega igual: contéstale y vuelve a la cola.
- **`next`.** Las tareas se abren en Codex. `permissionMode` `auto` es el revisor automático de Codex. En `model` y `effort`, solo los de Codex.
- **`followup` y `retro`.** Lo que programes desde aquí lo abrirá el temporizador en Codex. El temporizador es uno para los dos programas.
- **`retro`.** Los precios se buscan en la página oficial de quien hace cada modelo. No juntes en una misma comparación tareas hechas en Codex y en Claude Code: `claudeVersions` empieza por `codex` en las primeras.
