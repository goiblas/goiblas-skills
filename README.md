# goiblas-skills

Marketplace personal de Claude Code con mis skills y agentes. `factory` funciona también en [Codex](#factory-en-codex).

## Instalar

Desde GitHub, dentro de cualquier sesión de Claude Code:

```text
/plugin marketplace add goiblas/goiblas-skills
/plugin install goiblas@goiblas-skills
/plugin install factory@goiblas-skills
```

Después ejecuta `/reload-plugins` o abre una sesión nueva. Las skills aparecen como `/goiblas:<nombre>` y `/factory:<nombre>`. Los dos plugins son independientes.

Desde una copia local:

```text
/plugin marketplace add <ruta-a-esta-carpeta>
/plugin install goiblas@goiblas-skills
```

Para probar cambios sin instalar nada: `claude --plugin-dir ./plugins/goiblas`. Dentro de la sesión, `/reload-plugins` recarga los cambios.

El plugin no fija `version`, así que cada commit cuenta como versión nueva.

### Actualizar solo

En los marketplaces de terceros el auto-update viene apagado, y `marketplace.json` no tiene ningún campo para encenderlo. Lo enciende quien instala el plugin, de una de estas dos formas:

- En `/plugin`, pestaña **Marketplaces**: elige `goiblas-skills` y activa el auto-update.
- En `~/.claude/settings.json`:

  ```json
  {
    "extraKnownMarketplaces": {
      "goiblas-skills": {
        "source": { "source": "github", "repo": "goiblas/goiblas-skills" },
        "autoUpdate": true
      }
    }
  }
  ```

Con el auto-update encendido:

- La comprobación se hace una vez por sesión, en algún momento de los 10 minutos que siguen al primer mensaje.
- Si hay commits nuevos, aparece `Plugin updated: goiblas · Run /reload-plugins to apply`. Ejecuta `/reload-plugins` para usarlos ya. Si no, se cargan en el siguiente arranque.
- Desde una copia local no hace falta: el plugin lee los archivos de la carpeta en cada sesión.
- `DISABLE_AUTOUPDATER=1` o `DISABLE_UPDATES=1` también apagan el auto-update de plugins. Para mantenerlo, añade `FORCE_AUTOUPDATE_PLUGINS=1`.

Para actualizar a mano: `/plugin marketplace update goiblas-skills`.

No pongas `version` en `plugin.json` ni en `marketplace.json`: si la pones, nadie recibe los commits nuevos hasta que la cambies.

## Plugin `goiblas`

| Skill | Qué hace |
|-------|----------|
| `/goiblas:create-issue` | Registra una idea o un bug como issue de GitHub: aclara lo justo, busca duplicadas y te enseña el borrador. La crea solo cuando lo confirmas. |
| `/goiblas:implement` | Implementa una issue de GitHub o una tarea en texto: plan, código, revisión y commits locales. Abre el PR solo cuando se lo pides. |
| `/goiblas:implement-batch` | Implementa varias issues en paralelo, cada una en su worktree, con un solo plan que apruebas al principio. Abre un PR por issue y fusiona sola los que pasan el CI. |
| `/goiblas:review-pr` | Revisa una PR con un agente de contexto limpio que ejecuta los checks. Arregla en la rama los hallazgos que elijas. Hace push solo cuando se lo pides. |
| `/goiblas:discovery` | Explora si una idea merece la pena antes de abrir la issue: qué se reutiliza, qué es nuevo, riesgos y preguntas abiertas. Lo publica en un Artifact con un mockup marcado como CONCEPTO. |
| `/goiblas:local-qa` | Prueba en tu Chrome la app levantada en localhost, a partir de una issue, una PR o lo que le cuentes. Devuelve un informe con capturas por caso. |
| `/goiblas:dependency-bump` | Analiza una subida de dependencias (Dependabot, Renovate o local): qué cambia, dónde impacta, si los checks lo cubren y qué probar. Comenta en la PR solo si se lo confirmas. |

## `/goiblas:create-issue`

```text
/goiblas:create-issue el total del carrito no aplica el cupón con dos productos iguales
/goiblas:create-issue
```

Sin argumento usa lo que se esté hablando en la conversación. Solo se lanza a mano.

### Flujo

```text
entrada → repo → aclarar lo justo → duplicadas y etiquetas → BORRADOR (lo confirmas) → crear
```

| Fase | Qué pasa |
|------|----------|
| 0–1 | Recoge la petición y comprueba el repo: que admite issues, si es público y si es un fork. |
| 2 | Decide el tipo (bug, mejora, investigación o técnica) y pregunta solo lo que cambia la issue. Si la petición es demasiado vaga, para sin borrador. |
| 3 | Compara con las issues abiertas y busca entre las cerradas. Elige etiquetas entre las que ya tiene el repo. |
| 4 | Te enseña el borrador completo y espera. |
| 5 | Con tu "sí", crea la issue y te da la URL y el comando para implementarla. |

### Qué lleva la issue

- **Contexto**, de 1 a 3 frases, y **criterios de aceptación** como casillas. `implement` toma esos criterios como la verdad.
- Un bug lleva además los pasos para reproducirlo y qué se esperaba frente a qué pasa.
- Una investigación lleva la pregunta y los criterios de salida, en lugar de criterios de aceptación.
- Cuenta el qué, no el cómo: el enfoque y los archivos se deciden en el plan de `implement`.
- Va en el idioma de las issues que ya tiene el repo. Si no tiene ninguna, en español.
- Si el repo tiene plantillas de issue, sigue la que encaje.

### Punto de control

Uno: confirmar el borrador. Sin tu "sí" no se escribe nada en GitHub.

Además, la skill no preaprueba `gh issue create`. Salvo que tu configuración de permisos ya lo permita, Claude Code te pedirá permiso al ejecutarlo.

### Qué no hace

- Editar, comentar o cerrar issues que ya existen.
- Crear etiquetas, o asignar milestones, proyectos o personas.
- Crear issues en un repo distinto del actual.

### Requisitos

- `gh` con sesión iniciada (`gh auth status`).
- Lanzarla desde una copia local de un repo con remoto en GitHub.

## `/goiblas:implement`

```text
/goiblas:implement 123
/goiblas:implement https://github.com/owner/repo/issues/123
/goiblas:implement añadir un botón para copiar el enlace
/goiblas:implement 123 --model fable --effort high
```

Solo se lanza a mano. Claude no la activa por su cuenta.

### Modelo y esfuerzo

Sin flags, los dos agentes usan el modelo de la sesión. Para una tarea concreta:

- `--model <opus|sonnet|haiku|fable>`: modelo del executor y del reviewer.
- `--effort <low|medium|high|xhigh|max>`: esfuerzo de razonamiento de los dos.

Los flags no afectan al plan, que se hace en la conversación principal. Para planificar con otro modelo, cámbialo con `/model` antes de lanzar la skill.

### Flujo

```text
preparar → leer la tarea → detectar checks → PLAN (lo apruebas)
   → rama → executor ⇄ reviewer (máx. 3 vueltas) → commits locales → PARA
   → "crea el PR" → push + PR
```

| Fase | Quién | Qué pasa |
|------|-------|----------|
| 0–3 | conversación principal | Lee la issue, comprueba el estado de git y detecta los comandos de lint, typecheck y test. |
| 4 | conversación principal | Plan Mode. Te pregunta las dudas que cambian el plan y esperas a aprobarlo. |
| 5–6 | conversación principal | Crea la rama `tipo/issue-resumen` y convierte el plan en un JSON para los agentes. |
| 7 | `task-executor` | Escribe el código y los tests, y pasa los checks hasta que salen limpios. |
| 8 | `task-reviewer` | Revisa con contexto limpio. Los problemas críticos se arreglan solos. Los opcionales los eliges tú. |
| 9–10 | conversación principal | Commits atómicos en local y lista de lo que hay que probar a mano. |
| 11 | conversación principal | Solo si lo pides: push y PR con `Closes #N`. |

### Puntos de control

Hay tres momentos en los que la skill espera tu decisión:

1. Aprobar el plan.
2. Elegir qué warnings y sugerencias del reviewer se arreglan.
3. Pedir el PR.

Además, la skill no preaprueba `git push` ni `gh pr create`. Salvo que tu configuración de permisos ya los permita, Claude Code te pedirá permiso al ejecutarlos.

### Prueba en navegador

Solo en proyectos con Playwright (`playwright.config.*` o la dependencia `@playwright/test`).

- El plan dice si la tarea lleva prueba en navegador, para qué criterios y con qué comando. Al aprobar el plan la autorizas.
- El executor escribe un test end-to-end imitando uno que ya exista, de donde saca cómo iniciar sesión, y lanza solo ese test con `--trace on`.
- El informe final da la ruta de la traza. Se abre con `playwright show-trace <ruta>`.
- Si el test no se puede ejecutar por el entorno (servidor, base de datos, navegadores sin instalar), queda como "no ejecutada" y el flujo sigue.

Vídeo: Playwright no tiene opción de línea de comandos para grabarlo. Para tenerlo, activa `video: 'on'` en el `use` de la configuración de Playwright del proyecto. La skill no cambia esa configuración.

### Ramas

La skill crea la rama sola, sin pedir confirmación:

- Si ya estás en la rama de la issue (`feat/123-…` o `123-…`), sigue en ella.
- Si esa rama existe pero estás en otra, cambia a ella.
- Si no existe, crea `tipo/issue-resumen` desde la rama por defecto actualizada, estés donde estés.

Las reglas del proyecto se leen de su `CLAUDE.md`. No hace falta ningún archivo de reglas aparte.

### Requisitos

- `git`
- `gh` con sesión iniciada (`gh auth status`). Sin él, la skill funciona pero no lee issues ni abre PR.

### Adaptarla a un proyecto

La skill detecta los comandos a partir de `package.json`. Si un proyecto usa otros, escríbelos en su `CLAUDE.md` y tendrán prioridad:

```markdown
## Checks

- lint: `pnpm lint`
- typecheck: `pnpm typecheck`
- test: `pnpm vitest run`
```

Las reglas de arquitectura del proyecto también van en su `CLAUDE.md`. Los dos agentes lo reciben automáticamente.

## `/goiblas:implement-batch`

```text
/goiblas:implement-batch 12 15 18
/goiblas:implement-batch 12 15 --parallel 2
/goiblas:implement-batch 12 15 18 --model sonnet --effort high
```

Solo se lanza a mano. Es la única skill del plugin que hace push, abre PR y fusiona sin pedírtelo en cada paso: lo autorizas una vez, al aprobar el plan.

- De 1 a 6 issues por ejecución. Solo issues, no texto libre: créalas antes con `/goiblas:create-issue`.
- `--parallel <1-4>`: cuántas se trabajan a la vez. Por defecto 3.
- `--model` y `--effort` funcionan igual que en `implement`.

### Flujo

```text
preparar → leer las issues → PLAN CONJUNTO (lo apruebas)
   → cada issue en su worktree: executor ⇄ reviewer (máx. 3 vueltas) → commits → push + PR
   → CI → fusión de una en una → borrar worktree y rama
   → informe
```

| Fase | Quién | Qué pasa |
|------|-------|----------|
| 0–3 | conversación principal | Lee las issues y deja fuera las cerradas y las que ya tienen rama o PR. Detecta los checks, si hay CI y el método de fusión del repo. |
| 4 | conversación principal | Plan Mode. Un solo plan con una ficha por issue y los choques entre ellas. Es la única parada. |
| 5 | conversación principal | Guarda el plan y el estado en disco, para aguantar una ejecución larga. |
| 6 | `task-executor` y `task-reviewer` | Cada issue se implementa y se revisa en su worktree. Se arreglan solos los problemas críticos y los warnings. |
| 6 | conversación principal | Commits, push, PR, espera del CI, fusión y limpieza. |
| 7 | conversación principal | Informe con el resultado de cada issue y lo que te toca a ti. |

### Qué apruebas con el plan

- Una ficha por issue: criterios de aceptación, enfoque, archivos, tests, commits y rama.
- Los **choques**: dos issues que tocan el mismo archivo, que añaden dependencias o que añaden una migración no van a la vez. La segunda espera a que la primera esté fusionada y sale de la base ya actualizada.
- Qué issues se fusionan solas (`automática`) y cuáles se quedan en PR abierto (`manual`). Puedes cambiarlo antes de aprobar.
- La lista literal de lo que autorizas: ramas, worktrees, push, PR, fusión y borrado de lo fusionado.

Después del plan no pregunta nada más. Una issue que se atasca se queda parada con su motivo y las demás siguen.

### Cuándo no fusiona sola

Una issue se queda en PR abierto si:

- El repo no tiene CI, o la issue no tiene ningún check.
- Las reglas del proyecto piden tu confirmación antes de fusionar.
- Toca migraciones o borra datos, autenticación, permisos, pagos, secretos, CI, despliegue o infraestructura.
- Cambia una API o un formato que usan otros.
- Tras 3 vueltas quedan warnings sin arreglar.

Para que nunca fusione sola en un proyecto, escribe en su `CLAUDE.md` que las fusiones necesitan tu confirmación.

### Comprobaciones antes de cada fusión

Se fusiona de una en una. Antes de cada una:

1. Si la base ha cambiado desde que pasó el CI de ese PR, pone la rama al día (`gh pr update-branch`) y espera al CI otra vez. Así el verde es del código tal como va a quedar.
2. El PR sigue abierto, no es draft y no tiene cambios pedidos.
3. La rama está en el mismo commit que se revisó. Si alguien ha subido algo más, no fusiona.
4. No hay conflictos y ninguna regla de la rama lo impide.
5. Todos los checks están en verde.

Nunca usa `--admin`, `--force` ni `--no-verify`, y nunca resuelve un conflicto a mano.

### Si el CI falla

- **Lo causa el PR** → lo arregla, hasta 2 veces, y el arreglo pasa por el revisor.
- **Ya fallaba en la rama base** → deja el PR abierto y lo dice. No arregla la base.
- **Fallo pasajero** (red, tiempo agotado) → relanza los jobs fallidos una vez.

### Reanudar

El estado son archivos `.claude/worktrees/.implement-batch.*`. Si la sesión se corta, lanza la skill otra vez: detecta la ejecución a medias y te ofrece reanudarla.

### Permisos

La skill preaprueba sus comandos de git y `gh`, pero Claude Code solo mantiene esa preaprobación hasta tu siguiente mensaje. Después depende de tu configuración:

- Con el modo de permisos automático, corre sin pararse.
- Sin él, te pedirá permiso en el push, en el PR y en la fusión. Para evitarlo, añade reglas en `.claude/settings.local.json` del proyecto:

```json
{
  "permissions": {
    "allow": [
      "Bash(git fetch *)",
      "Bash(git ls-files *)",
      "Bash(git worktree list *)",
      "Bash(git worktree add *)",
      "Bash(git worktree remove *)",
      "Bash(git branch -d *)",
      "Bash(git push origin --delete *)",
      "Bash(git -C * status *)",
      "Bash(git -C * diff *)",
      "Bash(git -C * log *)",
      "Bash(git -C * rev-parse *)",
      "Bash(git -C * merge-base *)",
      "Bash(git -C * add *)",
      "Bash(git -C * commit *)",
      "Bash(git -C * pull --ff-only *)",
      "Bash(git -C * push -u origin *)",
      "Bash(gh issue view *)",
      "Bash(gh pr view *)",
      "Bash(gh pr create *)",
      "Bash(gh pr checks *)",
      "Bash(gh pr update-branch *)",
      "Bash(gh pr merge *)",
      "Bash(gh run view *)",
      "Bash(gh run list *)",
      "Bash(gh run rerun *)",
      "Bash(sleep *)",
      "Bash(tar --null -T - -cf -)",
      "Bash(tar -xf - -C *)",
      "Bash(pnpm install --frozen-lockfile)"
    ]
  }
}
```

- Cambia la última por el comando de instalación de tu gestor de paquetes.
- Las reglas `git -C * …` están sin probar: la documentación dice que el `*` puede ir en medio del patrón, pero no trae ningún ejemplo con `-C`. Si te sigue pidiendo permiso en esos comandos, es esto.
- Valen para cualquier sesión de Claude Code en ese proyecto, no solo para esta skill. Con `Bash(gh pr merge *)` permitido, Claude puede fusionar un PR sin preguntarte siempre que algo se lo pida.

Los agentes ejecutan los checks con `cd <worktree> && <comando>`. Si hoy `implement` te pide permiso para `pnpm lint`, aquí también.

### Límites

- **No hay prueba en navegador.** Varias copias del proyecto arrancando su servidor chocan en el puerto. Si una issue la necesita, usa `implement`.
- **Recursos compartidos.** Si tus tests usan la misma base de datos o el mismo puerto, lanza con `--parallel 1` o define los comandos de worktree del proyecto.
- **CI.** Cada PR puede pasar el CI dos veces: al abrirse y al ponerse al día antes de fusionar.
- **Repos públicos.** El texto de una issue llega a los agentes y nadie mira antes de fusionar. Lee las issues antes de pasarlas.
- **La copia principal no se toca.** Para tener lo fusionado, haz `git pull` en la rama base.

### Adaptarla a un proyecto

Además de los checks (como en `implement`), el `CLAUDE.md` del proyecto puede definir cómo se crea y se borra un worktree. Hace falta si un worktree necesita algo más que `git worktree add` y las dependencias: una base de datos propia o puertos distintos.

```markdown
## Worktrees

- crear: `pnpm worktree:new <rama> <base>`
- borrar: `pnpm worktree:rm <rama>`
```

Sin esa sección, la skill crea el worktree en `.claude/worktrees/`, instala las dependencias según el lockfile y copia los archivos que liste `.worktreeinclude`. Ese archivo va en la raíz, con la sintaxis de `.gitignore`, y sirve para los `.env`:

```text
.env
.env.local
```

### Requisitos

- `git` y `gh` con sesión iniciada, y permiso de escritura en el repo.
- Lanzarla desde la copia principal del repo, no desde un worktree.

## `/goiblas:review-pr`

```text
/goiblas:review-pr
/goiblas:review-pr 42
/goiblas:review-pr https://github.com/owner/repo/pull/42
/goiblas:review-pr 42 --model fable --effort high
```

Sin número revisa la PR de la rama actual. Solo se lanza a mano.

Los flags `--model` y `--effort` funcionan igual que en `implement`.

### Flujo

```text
preparar → checkout de la PR → detectar checks → pr-reviewer → INFORME (eliges)
   → executor ⇄ pr-reviewer (máx. 3 vueltas) → commits locales → PARA
   → "súbelo" → push
```

| Fase | Quién | Qué pasa |
|------|-------|----------|
| 0–2 | conversación principal | Lee los datos de la PR, se coloca en su rama y detecta los comandos de lint, typecheck y test. |
| 3 | `pr-reviewer` | Revisa con contexto limpio: lee el cambio, ejecuta los checks y comprueba lo que afirma la descripción. |
| 4 | conversación principal | Te enseña el informe y espera a que digas qué hallazgos arreglar. |
| 5 | `task-executor` | Arregla solo los hallazgos elegidos y pasa los checks. |
| 6 | `pr-reviewer` | Uno nuevo comprueba que cada arreglo resuelve su hallazgo, que no rompe nada que antes funcionara y que cada descarte está probado. |
| 7–8 | conversación principal | Un commit por arreglo, en local, y lista de lo que hay que probar a mano. |
| 9 | conversación principal | Solo si lo pides: push a la rama de la PR. |

### Puntos de control

1. Elegir qué hallazgos se arreglan: "todos", "los críticos", "C1 y W2" o "ninguno".
2. Pedir el push.

La skill nunca escribe en la PR: ni comentarios, ni aprobación, ni merge.

### Contexto limpio

El revisor es un sub-agente y arranca en blanco: recibe el número de la PR, el commit base y los checks. No ve la conversación, así que puedes lanzar la skill en el mismo chat donde implementaste el cambio.

### Hallazgos

Cada hallazgo trae el archivo y la línea, con qué entrada falla y qué ve el usuario.

- `CRITICAL`: rompe algo o hace fallar un check. Lleva evidencia `VERIFICADO` o `SIN VERIFICAR`.
- `WARNING`: puede dar problemas, incumple una regla del proyecto o la descripción afirma algo que el código no hace.
- `SUGGESTION`: mejora de calidad.

Un hallazgo `SIN VERIFICAR` se arregla empezando por el test que lo reproduce. Si el test pasa sin cambiar nada, el hallazgo era falso y se descarta. Antes de darlo por descartado, el revisor comprueba que ese test usa justo el caso del hallazgo. Si no, vuelve a la lista de arreglos.

### Checks que ya fallaban

El revisor guarda qué tests y qué errores fallaban antes de arreglar nada.

- Esos fallos no se tocan, salvo que un hallazgo elegido los pida.
- Solo cuenta como roto por un arreglo un fallo que no estaba en esa lista.
- Límite: con más de 30 fallos en un check la lista va por archivo. Ahí no se ve un arreglo que quita un error y mete otro en el mismo archivo.

### Requisitos

- `git` y `gh` con sesión iniciada.
- Lanzarla desde una copia local del repo de la PR, con las dependencias instaladas. Sin ellas los checks quedan como "no ejecutado" y la revisión es solo de lectura: una PR sin hallazgos sale entonces como "solo leída", no como "limpia".

## `/goiblas:discovery`

```text
/goiblas:discovery exportar el historial de pedidos a CSV
/goiblas:discovery 57
```

Acepta la idea en texto o el número de una issue. Solo se lanza a mano.

### Flujo

```text
entender la idea → investigar el código → capturas reales (si la app está levantada) → mockup → informe → Artifact
```

- **El informe es lo importante**: qué se reutiliza (con ruta de archivo), qué es nuevo, riesgos y preguntas abiertas. No te dice si es viable: eso lo decides tú.
- **El mockup replica la pantalla real** con los estilos del proyecto y añade solo lo que cambia. Lleva siempre la etiqueta CONCEPTO.
- Las capturas son opcionales: sin la app levantada, el Artifact sale solo con el mockup.
- Termina con el comando para abrir la issue con `/goiblas:create-issue`.

### Qué no hace

- Editar código, arrancar la app ni crear la issue.

### Requisitos

- La extensión Claude in Chrome, solo para las capturas.

## `/goiblas:local-qa`

```text
/goiblas:local-qa 42
/goiblas:local-qa mira cómo queda el formulario de alta en móvil
/goiblas:local-qa
```

Sin argumento prueba la rama actual: su issue si el nombre empieza por el número, o su diff. Solo se lanza a mano.

### Flujo

```text
entrada → app levantada → plan de casos → recorrido con evidencia → informe
```

- Un caso por criterio de aceptación, más los casos límite que el diff podría romper.
- Cada PASS o FAIL lleva evidencia: una captura, una petición con su status o un dato releído tras recargar.
- Veredicto: OK, OK con observaciones, hay que arreglar o bloqueado.

### Límites

- **Solo localhost.** Usa tu Chrome real, así que no navega a ningún otro dominio.
- No arranca la app: si no responde, te dice qué comando la levanta.
- Si la app pide sesión, la inicias tú en la pestaña. Nunca escribe contraseñas.
- No publica nada en la PR ni en la issue.

### Requisitos

- La extensión Claude in Chrome conectada.
- `gh` con sesión iniciada para leer issues y PR (opcional con texto libre).

## `/goiblas:dependency-bump`

```text
/goiblas:dependency-bump 88
/goiblas:dependency-bump
```

Sin argumento usa la PR de la rama actual o, si no tiene, los cambios locales. Solo se lanza a mano.

### Qué responde

| Eje | Qué mira |
|-----|----------|
| Qué cambia | El lockfile (no el título de la PR), el changelog de cada versión intermedia y otros paquetes movidos. |
| Radio de impacto | Dónde se importa, qué partes del paquete se usan y si el riesgo está en ejecución o en el build. |
| Prueba manual | Si los workflows de CI cubren la zona afectada. Un CI en verde que no la prueba no cuenta. |
| Confianza | Nota y porcentaje, con la incertidumbre concreta que queda. |

### Punto de control

Uno: comentar el informe en la PR. Sin tu "sí" no escribe nada en GitHub.

### Qué no hace

- Instalar, tocar el lockfile, aprobar ni mergear.

### Requisitos

- `gh` con sesión iniciada. Para paquetes de npm, `npm` para encontrar el repo de origen.

## Plugin `factory`

Flujo de trabajo por tareas, común a todos los proyectos. Crea tareas, las implementa, revisa la PR y mide cómo va para mejorarlo.

### `/factory:init`

```text
/factory:init
/factory:init cómo se limpia al fusionar
/factory:init tamaños de pantalla
```

Prepara un proyecto. Lee el repo, deduce los checks, cuándo tiene que correr el CI, la limpieza y el despliegue, y te pregunta lo que no puede saber, sobre todo qué te importa en la revisión. También propone en qué tamaños de pantalla mirar cada parte, según lo que ve en el código. Enseña el texto y lo escribe en el `CLAUDE.md`, o en el `AGENTS.md` si es ahí donde tienes las reglas, solo si le dices que sí. No hace commit.

Si los tests del proyecto tienen trampas, como datos que comparten o cosas que no se pueden lanzar a la vez, propone un `AGENTS.md` corto en su carpeta. Así no ocupan sitio en el archivo principal, y los agentes lo leen antes de tocar un test.

Es opcional: sin configurar, el flujo usa valores por defecto. Se puede repetir para ponerlo al día.

| Sección | Para qué |
|---------|----------|
| `## Tareas` | Etiquetas, idioma y secciones extra de las tareas |
| `## Implementación` | Checks, cuáles son lentos, camino, rondas y si la PR se abre sola |
| `## Revisión` | Qué te importa, en qué tamaños se mira y quién fusiona |
| `## CI` | Cuándo corre el CI completo en GitHub |
| `## Al fusionar` | Qué ejecutar antes y después de limpiar |
| `## Despliegue` | Cómo saber si algo está en producción y dónde mirar |
| `## Cola` | Cuántas tareas a la vez y cuáles están listas |
| `## Panel` | Qué enlaces quieres ver siempre en el panel lateral |

Todas valen en cualquiera de los dos archivos.

### Factory en Codex

Las diez skills funcionan también en Codex, desde el mismo repo. En Claude Code no cambia nada.

```bash
codex plugin marketplace add goiblas/goiblas-skills
codex plugin add factory@goiblas-skills
```

Se lanzan con `$factory:next` en lugar de `/factory:next`, y solo a mano. Abre Codex con permiso para lo que el flujo necesita:

```bash
codex --approve-for-me --add-dir ~/.goiblas-factory -c sandbox_workspace_write.network_access=true
```

La primera vez pide confiar en un hook: es el que apunta cuándo una tarea se para a pedirte un permiso. Contesta a esa pregunta, y a la de confiar en la carpeta, antes de lanzar una cola: si no, saldrían en cada tarea y ninguna arrancaría.

**Qué cambia:**

- No hay panel lateral, ni sus pestañas. Las decisiones y los enlaces salen en el chat y en la PR. El estado de la cola, con `$factory:next status`.
- El plan y las preguntas van en el chat, sin diálogos.
- Los agentes y los workflows los lanza `scripts/codex.mjs`, cada uno en su propio Codex, con el modelo y el esfuerzo de la sesión. Los modelos de Claude no valen.
- Si contestas en la PR, la sesión se entera sola solo dentro de la app de Herdr. Fuera, escribe en ella «mira la PR».
- La cola y las revisiones programadas abren Codex si las lanzaste desde Codex. Al móvil avisa la cola, no la sesión, y solo si tienes también `claude` instalado.
- La prueba de Sonnet en tareas rápidas no se hace.

**Eventos.** Van a la misma base de datos: fases, tokens por modelo y por agente, tiempos, esperas y cortes por límite de uso o fallo del servidor. En `claude_version` sale `codex <versión>`. Los tokens se leen de los archivos de sesión de Codex, que son internos y pueden cambiar con cualquier versión: si no se entienden, el dato queda vacío.

### Checks locales y CI

`factory` lanza los checks del proyecto con `scripts/checks.mjs`, que apunta en tu máquina con qué código exacto ha pasado cada uno.

- **No se repite lo que ya pasó.** Si el código es el mismo, contesta al momento, aunque pasara en otra carpeta o en otra fase. Cuentan los archivos sin commitear. Un check que falló se repite siempre.
- **Sin CI en la PR, la revisión solo fusiona si consta** que cada check pasó en ese commit. No basta con que Claude diga que ha pasado.
- **Los lentos, una vez.** Los que marques así en `## Implementación` se pasan enteros al final, justo antes de fusionar. En cada ronda, solo sus archivos relacionados con el cambio. En las tareas de una cola, ni siquiera ahí: van al vaciarse la cola.
- **Los archivos de tests lentos ya pasados** se le dicen al siguiente agente, con el commit y si la app iba en desarrollo o compilada, para que no los lance otra vez con el mismo código. Puede repetirlos si duda del resultado. No cuentan para fusionar: eso sigue siendo lo apuntado. En el camino profundo y en modo persistente no llegan a los agentes que construyen, solo a la revisión de la PR.
- Lo que git ignora no cuenta como código. Si cambias el `.env` o la base de datos y quieres repetir un check, es `--force`.

**Cuándo corre el CI lo dice cada proyecto**, en `## CI`. La idea es que los checks locales basten para fusionar, y que el CI completo corra donde importa y frene si falla:

```markdown
## Implementación

- Checks: `pnpm lint`, `pnpm typecheck` y `pnpm vitest run`.
- Checks lentos, una vez al final: `pnpm test:integration`. Un archivo: `pnpm test:integration <ruta>`.

## CI

- No corre en las PR: valen los checks locales.
- Completo antes de publicar en producción. Si falla, no se publica.
- A mano: `gh workflow run ci.yml --ref <rama>`. También en una PR que cambie dependencias.
```

La sección le dice a `factory` qué esperar. Quien lo cumple es el workflow, con su `on:`. `/factory:init` propone las dos cosas y no toca el workflow sin un sí aparte. Sin la sección, si el CI corre en las PR, la revisión lo espera como siempre.

Para saber qué check te cuesta más, desde la carpeta de este repo:

```bash
node plugins/factory/scripts/checks.mjs stats --project <owner/repo>
```

Fuera del modo automático, un permiso como `Bash(pnpm *)` ya no cubre los checks, porque van envueltos. Para que no pregunte, añade a `permissions.allow` una regla por comando, con la ruta que salga en la pregunta y un `*` en el lugar de la versión: `"Bash(node \"<ruta>/factory/*/scripts/checks.mjs\" run test -- pnpm vitest run)"`.

### Panel lateral

Se abre solo al empezar una implementación o una revisión, y también al volver a una sesión que se quedó a medias. Está para que sepas dónde está todo en unos segundos. Tiene tres pestañas:

- **Resumen:** qué necesita de ti, tarea, fase y ronda, por dónde va el plan, lo último que ha pasado, dónde probar la app, lo que pediste y no está hecho, lo que se hizo sin pedirlo, las decisiones con las dudosas primero, y los enlaces a la issue y la PR.
- **Plan:** los pasos, con lo hecho y lo que falta, y debajo el plan entero. Sale desde que te pide que lo apruebes.
- **Cola:** las tareas de `/factory:next` de este proyecto: las que te necesitan, en marcha, fusionadas y pendientes. Cada una con su PR, cuánto ha tardado sin contar lo que te ha esperado, y los modelos que ha usado. Sale en cualquier sesión del proyecto, también con `/factory-panel` en una sin tarea. Si no hay cola en marcha, enseña la última.

**Capturas.** Si la PR cambia la interfaz, sale una pestaña más con cada pantalla en los tamaños en que la ha mirado la revisión, y se renueva tras cada arreglo. Al pulsar una se abre entera en el visor del sistema. Además se dibujan en el panel si tu terminal sabe (kitty, Ghostty, WezTerm, iTerm2 o la app de escritorio de Claude). No se suben a ningún sitio: a la PR solo van las de lo que tengas que mirar.

**Dónde probarla.** El apartado "Pruébala" sale solo cuando hay algo que abrir:

- **En tu ordenador:** la app levantada desde la carpeta de la tarea. No se queda en marcha mientras te espera: di «levántala» en esa sesión y sale el enlace. Se para cuando terminas.
- **Versión de prueba:** la del último commit de la PR, si Vercel, Railway o GitHub Actions (con `environment`) la publican y avisan a GitHub. Si la tuya no pasa por GitHub, di en `## Panel` cuál es. Tarda hasta un minuto en salir.

Al fusionar o cerrar la PR se quitan las dos.

**Nada levantado mientras te espera.** Cada tarea puede tener dos entornos, el suyo y el de la copia del revisor, y con varias a la vez agotan la memoria. Al quedarse esperándote se paran los dos, y se levantan otra vez con «levántala» o si pides cambios.

- Solo se paran los procesos que arrancó esa sesión de Claude en las carpetas del proyecto. Los tuyos y los de otras tareas siguen.
- Las bases de datos, los `.env` y las carpetas no se borran.
- Los contenedores solo se paran con el comando del proyecto, si tiene uno que conserve los datos. Ponlo en `## Implementación`.
- Si una tarea se para a mitad, por ejemplo por un permiso o por el límite de uso, su entorno sigue en marcha.

Si lo cierras no vuelve a abrirse solo: `/factory-panel` lo abre. Con el panel cerrado, un aviso te dice cuándo te necesita.

- Hace falta Claude Code 2.1.287 o posterior.
- Claude Code no deja que se abra solo en un terminal de menos de 144 columnas. Entonces sale una línea encima del cuadro de texto con la fase y lo que te pide. Pulsa en ella o escribe `/factory-panel`: así se abre con cualquier ancho.
- Lo que enseña está en `~/.goiblas-factory/panels/`, un archivo por sesión. No sale de tu máquina y se borra a los 30 días.
- Durante un workflow el plan no avanza paso a paso. El detalle está en `/workflows`.

### `/factory:create-task`

```text
/factory:create-task el total del carrito no aplica el cupón con dos productos iguales
/factory:create-task
```

Sin argumento usa lo que se esté hablando en la conversación. Solo se lanza a mano.

```text
repo → tipo → aclarar lo justo → duplicadas → BORRADOR (lo confirmas) → crear
```

| Tipo | Etiqueta | Cuándo | Se acepta si |
|------|----------|--------|--------------|
| Bug | `type:bug` | Algo falla | Los pasos que fallaban ya funcionan, y se comprobó antes que fallaban |
| Mejora | `type:feature` | Se sabe qué construir | Cada comportamiento se comprueba usando la app |
| Técnica | `type:technical` | Refactor, dependencias, CI | Estado final comprobable, sin cambios para el usuario |
| Rendimiento | `type:performance` | Carga, tamaño, velocidad | Una métrica pasa de X a Y |
| Investigación | `type:research` | Hay una pregunta que se responde sin ti | Hay una decisión escrita y las tareas que salen de ella, o el motivo para no hacer nada |
| Iterativa | `type:iterative` | Se sabe qué parte mejorar, pero no cómo | Tú dices que está bien |

- La tarea no lleva tamaño ni modo de trabajo: se deciden al implementar.
- Sugiere si está lista para que `/factory:next` la haga sin ti, y por qué. Con tu sí al borrador, le pone `ready`. Para no ponerla, "sí, sin ready".
- Si la etiqueta no existe en el repo, la crea junto con la tarea. El borrador lo avisa.
- Si una petición mezcla varios resultados independientes, propone dividirla.

**Adaptarla a un proyecto.** Una sección `## Tareas` en su `CLAUDE.md` cambia las etiquetas, el idioma o añade secciones:

```markdown
## Tareas

- etiquetas: bug → `bug`, mejora → `enhancement`
- idioma: inglés
- en una Mejora, añadir la sección "Analítica" con los eventos que se miden
```

### `/factory:implement`

```text
/factory:implement 42
/factory:implement 42 --pr
/factory:implement 42 --persistent
```

Lleva una tarea hasta una rama lista para revisar. Claude lee el código y elige el camino. `--path` lo fuerza.

| Camino | Para | Qué hace |
|--------|------|----------|
| `quick` | Cambio pequeño y claro | Sin plan que aprobar. Código, checks y una comprobación |
| `normal` | Lo habitual | Plan corto que apruebas, un agente construye y otro comprueba |
| `deep` | Varias soluciones posibles o mucho alcance | Tres planes en paralelo, se elige el mejor y se construye por fases |

Antes de la PR hay una comprobación corta: ¿cumple la tarea? Al abrirla se lanza siempre `/factory:review`, que la revisa a fondo y decide si la fusiona.

**Todo se comprueba, pero no todo deja un test.** Antes de escribir, mira qué está ya cubierto y elige la prueba más barata que se enteraría del fallo:

- Un bug se reproduce antes de arreglarlo. Un refactor se compara con el código viejo. Lo que se ve o se pulsa se usa en el navegador.
- Mientras trabaja, solo lanza los tests afectados. Puede usar tests y scripts temporales, y los borra al acabar.
- **Un test se queda solo si** protege algo que importa o que se rompe con facilidad, y ningún otro se enteraría. En el nivel más rápido posible: unitarios de negocio, integración para lo que solo falla al juntar piezas y navegador para los flujos críticos.
- Los que se quedan no usan esperas fijas ni comparten datos con otro archivo, para que no fallen a ratos.
- Un test que hoy no puede pasar se marca como fallo esperado en vez de saltarlo: así avisa cuando ya se puede quitar la marca.
- Terminar sin tests nuevos vale. La PR dice qué se comprobó, qué tests quedan y por qué, y qué no se pudo comprobar.

La revisión usa el mismo criterio: no pide un test por costumbre, y propone quitar los nuevos que sobran. Si un proyecto quiere otra cosa, lo dice en su `## Implementación`.

**Lo que no sabes del cambio.** Al terminar, un agente nuevo compara lo hecho con lo que pediste: la tarea, lo que has dicho tú y el plan, si lo hay. Solo cuenta lo que notarías al usar la app, y cada cosa sale una vez, en el panel y en la PR:

- **Pedido y sin hacer:** lo que falta, y por qué.
- **Hecho sin pedirlo:** lo que se añadió.
- **Decidido sin preguntarte:** lo que pediste, hecho de una forma que no sabías.

Sin nada que contar, no sale nada. Lo que se puede hacer o quitar en el momento se arregla y no se cuenta. No para la fusión por sí solo: la revisión resuelve lo que pueda, te pregunta lo que sea tuyo y deja la PR al día, sin avisos viejos. Corre una vez por tarea, con Sonnet si no usas `--model`. La idea sale del mod [decisions](https://github.com/codenotary/claude-code-decisions), de Codenotary.

| | Cuándo abre la PR |
|---|---|
| Por defecto | Cuando se lo pides, después de probarlo en local |
| `--pr` | Sola, al terminar |
| `--persistent` | Sola, y sin preguntarte nada por el camino |

Pedir la PR, o usar `--pr` o `--persistent`, es el permiso para hacer push de su rama, abrirla y revisarla.

**Con `--persistent`:**

- Ante una duda elige lo más fácil de deshacer y lo apunta. Las dudas salen arriba en la PR.
- Repite comprobar y arreglar hasta que un agente nuevo no encuentra nada. Para antes si dos rondas seguidas no mejoran nada, o a las 20. `--rounds` cambia el máximo.
- Nunca hace lo que no se puede deshacer: borrar datos, migrar una base de datos que no sea local, desplegar, enviar algo o gastar dinero.

**Antes de irte y dejarlo trabajando:**

- El ordenador encendido y la sesión abierta: un workflow no sigue si se cierra.
- Un modo de permisos que no pregunte por cada comando, como el automático. Si no, se queda esperándote.
- Gasta bastantes más tokens que el modo normal. Empieza con `--rounds 5` para hacerte una idea.

Los bucles son dos workflows, `/factory:plan-options` y `/factory:build`. Los lanza la skill: no hace falta usarlos a mano.

**Prueba de modelo, temporal.** En las tareas `quick` con `--persistent`, si la sesión va con Opus, una de cada dos la construye y arregla Sonnet, con el mismo esfuerzo. Las revisiones siguen con el modelo de la sesión. Termina sola con 10 tareas de cada, y `/factory:retro` las compara. Para dejar una fuera, `--model opus`. Para pararla, `TASKS_PER_ARM = 0` en `scripts/lib/trial.mjs`.

**Adaptarla a un proyecto.** Una sección `## Implementación` en su `CLAUDE.md`:

```markdown
## Implementación

- Persistente: 10 rondas como máximo.
- Abre la PR sola al terminar.
- Todo lo que toque pagos va por el camino profundo.
- Los tests de navegador se lanzan con `pnpm e2e`.
```

**Investigaciones.** No hay rama ni PR: el resultado es una respuesta con pruebas y las tareas que salen de ella. Si está en el código, lo lee, lo mide o hace un prototipo. Si hay que comparar fuentes de fuera, lanza el workflow `deep-research` de Claude Code, que gasta bastante más. Con tu sí crea las tareas, deja la decisión en la issue y la cierra.

### `/factory:review`

```text
/factory:review 42
/factory:review --dry-run
```

Revisa a fondo una PR y decide qué pasa con ella. La lanza `/factory:implement` al abrir la PR. También la puedes lanzar tú. Sin número, la de la rama actual.

**Lanzarla es el permiso** para arreglar fallos, hacer push a la rama de la PR, comentar, crear tareas de bugs que ya estaban y fusionar. Con `--dry-run` no sale nada de tu máquina: revisa y te cuenta qué haría.

```text
preparar → intentar romperla ⇄ arreglar (máx. 10 rondas) → checks completos o CI → veredicto → fusionar y cerrar | pedirte algo concreto
```

**Revisor y autor hablan.** El revisor es un agente que no ha visto cómo se hizo, y es el mismo de principio a fin. Demuestra cada fallo. La sesión que implementó lo arregla, o explica con un hecho por qué no está de acuerdo. Si no se ponen de acuerdo en dos intentos, decides tú.

**Elige las pruebas según el riesgo:** checks y criterios siempre. Tests de casos límite, regresiones, mutaciones, medidas, seguridad y uso de la app en móvil, tableta y escritorio, cuando el cambio lo pide. Trabaja en una copia desechable del repo, así que puede romper código sin tocar tu trabajo.

**Las pantallas se miran a la vez que se revisa el código,** con la app de la tarea, mientras el revisor usa la de su copia. Son dos copias de la app en marcha a la vez, así que solo lo hace si el ordenador va holgado: en un Mac, con más del 40 % de la memoria libre. Si no, primero una cosa y después la otra.

**También simplifica,** si queda más simple y se comporta igual.

| Salida | Cuándo |
|--------|--------|
| Fusiona | CI en verde, o los checks locales apuntados en ese commit, cada criterio con una prueba, sin fallos importantes y sin nada que preguntarte |
| Confirmación | Todo funciona, pero hay una decisión que es tuya |
| Revisión humana | Hay algo que tienes que ver o que no se ha podido probar |

**Cuando te necesita,** deja en la PR una lista de puntos. Cada uno dice dónde mirar, por qué te lo pide, los pasos, una pregunta concreta, qué haría la revisión y, si se ve, una captura o un vídeo. Puedes contestar en el chat o en la PR, también desde el móvil: la sesión espera casi dos horas.

**Cuando fusiona, cierra todo:** actualiza la rama base en local, borra la rama y las carpetas de la PR, instala dependencias y aplica las migraciones pendientes en tu base de datos local si hace falta, o lo que diga `## Al fusionar`, y, dentro de [Herdr](https://herdr.dev), cierra el panel y la sesión de Claude. Si hay cambios sin commitear, procesos en marcha o algo falla, no lo toca, no cierra y te lo dice. Una migración que borra o reescribe datos te la pregunta antes.

**Bugs que ya estaban:** crea su tarea, 3 como mucho, y no los arregla en esta PR.

**Revisiones futuras:** si hay algo que solo se sabe en producción, el revisor apunta qué mirar, cómo y cuánto después del despliegue. Quedan escritas en la PR y, con el [temporizador](#factoryfollowup) instalado, se lanzan solas.

**Con qué criterio te avisa.** Se pregunta si la tarea lo pedía, si está comprobado y qué pasa si sale mal. Un cambio en un flujo que ya funcionaba, sin que nadie lo pidiera, se deshace. Si es necesario, te lo pregunta con el antes y el después. Los ejemplos están en `skills/review/judgement.md`.

**Adaptarla a un proyecto.** Las secciones `## Revisión`, `## Al fusionar` y `## Despliegue` de su `CLAUDE.md`, con tus palabras. Se leen de la rama base, así que una PR no puede cambiarlas para sí misma:

```markdown
## Revisión

- El proceso de donación no se toca sin avisarme.
- Las dependencias me dan igual si tienen mantenimiento.
- El móvil es lo primero: la mitad de los usuarios entra desde ahí.
- Tamaños: la tienda, en los tres. El panel de administración, solo en escritorio.
- Fusiono yo siempre.

## Al fusionar

Antes de limpiar, en el worktree:
- `pnpm db:drop`

Después, en la carpeta principal:
- `pnpm install`
- `pnpm db:migrate`, contra la base de datos local

## Despliegue

- Railway. El entorno en GitHub se llama `tienda / production`.
- Los errores se ven con `railway logs`.
```

**En qué tamaños se mira la interfaz.** Si el proyecto no dice nada, en móvil, tableta y escritorio, y sin uno de ellos la PR no se fusiona sola. Con una línea en `## Revisión` eliges los que hacen falta, para todo el proyecto o por partes. Si una PR toca dos partes, cada una se mira en los suyos. Un criterio de la tarea que hable de un tamaño manda sobre la regla. La PR dice qué tamaños no se han mirado y por qué regla.

**Lo que nunca se salta**, ni con tu confirmación: CI en rojo, conflictos, commits sin revisar y reglas de la rama. Además siempre pregunta si revertir la PR no arreglaría lo que hace, si la tarea es iterativa o si la PR es de otra persona.

**Requisitos:**

- `gh` con sesión iniciada. Para subir capturas y vídeos, `gh` 2.99 o posterior. Con una versión anterior el comentario se publica sin ellos.
- Para mirar la interfaz, Playwright en el proyecto. Sin él, lo que se ve en pantalla queda como no comprobado y te lo pide a ti.

### `/factory:followup`

```text
/factory:followup install
/factory:followup
/factory:followup cancel acme-tienda-42-1
/factory:followup uninstall
```

Lanza las revisiones que tienen que esperar a producción: rendimiento, errores nuevos, un trabajo programado. El revisor decide qué mirar y cuántos minutos después. Lo normal es que una PR no deje ninguna.

**El temporizador** es un LaunchAgent de macOS. Cada 5 minutos mira en GitHub si el commit ya está desplegado, sin gastar tokens. Cuando toca, abre Claude en un espacio nuevo de la app de Herdr, en la carpeta principal del proyecto y en modo automático, porque lo normal es que no estés delante. Hay que instalarlo una vez con `install`. Sin él, el resto del flujo funciona igual y las revisiones quedan escritas en la PR.

- **Va bien** → lo comenta en la PR y cierra el espacio.
- **Va mal** → lo comenta, crea una tarea con lo medido y deja la sesión abierta. No arregla ni revierte nada.
- **No se puede comprobar** → lo dice y deja la sesión abierta.

**Cómo sabe si está desplegado.** Vercel, Railway y GitHub Actions, si el job usa `environment`, avisan a GitHub, y con eso basta: busca el entorno de producción. Si el tuyo no se llama así, o despliegas en otro sitio, escribe en `## Despliegue` el nombre del entorno o un comando que acabe bien cuando el commit `$FACTORY_SHA` esté en producción.

- Con el Mac dormido o Herdr cerrado, espera y lo hace después.
- Si en 24 horas no ve el despliegue, lo deja y te sale una notificación, que abre la PR al pulsarla.
- Solo mira producción: no escribe datos ni envía formularios.
- Fuera del modo automático, la sesión puede pararse a pedirte un permiso.

### `/factory:retro`

```text
/factory:retro
/factory:retro --weeks 4
/factory:retro schedule
/factory:retro unschedule
```

Mira cómo ha ido el flujo con los eventos guardados y propone **como mucho tres cambios**, cada uno con su dato, su causa y el número que debería moverse. Comprueba también si los cambios anteriores funcionaron y, si no, propone deshacerlos.

Mira cuatro cosas juntas, porque mejorar una puede empeorar otra:

- **Calidad:** bugs escapados, PR revertidas, problemas tras el despliegue y correcciones tuyas.
- **Coste:** por tarea fusionada, por agente y en rondas sin avance.
- **Autonomía:** tareas fusionadas sin ti, preguntas de más, interrupciones y ejecuciones abandonadas.
- **Velocidad:** tiempo de trabajo y tiempo esperándote, por separado.

También mira, tarea a tarea, cuánto ha tardado y qué modelos la han hecho, para detectar los demasiado potentes.

Con menos de 5 casos dice "aún no se sabe". No cambia nada sin tu sí. Entonces abre una PR en este repo, sin fusionarla y sin tus cifras, porque el repo es público.

`schedule` lo programa los domingos a las 09:30, u otro día y hora. Necesita el temporizador de `/factory:followup install`. Se abre en modo automático. Si el Mac está dormido, se abre al despertar.

El coste en dólares sale de los precios oficiales, que la skill busca y guarda. Con una suscripción es un equivalente, no lo que pagas.

### `/factory:audit`

```text
/factory:audit añadir un producto
/factory:audit
```

Revisa el producto, o una parte, y te propone tareas para mejorarlo. Usa la app en local como alguien que quiere conseguir algo, **sin mirar el código**, y anota dudas, pasos de más y vueltas atrás. Después busca en el código lo que se puede cambiar desde varios sitios o se llama de dos maneras. Otro agente intenta desmontar lo que encuentra.

- Te enseña 7 problemas como mucho, con su dato, su captura y una propuesta. **Solo crea las tareas que elijas.**
- Sin argumento hace la lista de flujos del producto y mira los 3 más importantes. La siguiente vez sigue por donde iba.
- Lo que descartas se guarda y no te lo repite.
- Si le cuentas qué te molesta, no se lo dice al agente que mira. Al final te dice si lo ha encontrado solo.

Ve bien lo repetido, lo inconsistente y lo que no responde. No sabe qué confunde de verdad a tus usuarios ni qué te gusta: eso sale marcado como dudoso.

Necesita Playwright en el proyecto y que la app y su base de datos sean locales. Crea datos de prueba con `audit-` en el nombre.

### `/factory:audit-tests`

```text
/factory:audit-tests
/factory:audit-tests facturación
/factory:audit-tests los de navegador
/factory:audit-tests check 128
```

Audita los tests de un proyecto para tener menos y proteger igual lo que importa: cuáles sobran, cuáles son frágiles, lentos o fallan sin motivo, y qué cosas importantes no protege nadie.

- **Empieza por lo que importa:** dinero, permisos, datos, flujos principales y lo que más se ha roto según el historial. Sin decirle una parte, mira a fondo 3 zonas. La siguiente vez sigue por otras.
- **Mide con lo que ya hay:** los checks apuntados en tu ordenador y los registros del CI. Lanza una suite solo si hace falta, y nunca con una cola en marcha.
- **Demuestra que un test sobra:** rompe el código en una copia desechable y mira si otro se entera. Con tests unitarios lo hace con [Stryker](https://stryker-mutator.io/), sin añadirlo a tu proyecto. Con los de navegador y base de datos, a mano.
- **Propone** eliminar, combinar, simplificar, migrar de nivel o lanzar en otro momento, ordenado por lo que ahorra frente a lo que cuesta. El veredicto de cada archivo queda en un inventario fuera del repo.
- Te enseña 7 propuestas y 3 huecos como mucho. **Solo crea las tareas que elijas**, y no toca ningún test. Lo que descartas no te lo repite.

`check` compara el antes y el después de una PR o una rama que cambia tests: qué roturas del código se detectaban y ya no, y cuánto tarda cada versión.

### `/factory:next`

```text
/factory:next
/factory:next 42 51 47 --parallel 3
/factory:next status
/factory:next stop
/factory:next resume
/factory:next suite
/factory:next sidebar
```

Elige qué hacer ahora y lo trabaja solo. Mira las tareas abiertas con la etiqueta `ready`, descarta las que no se pueden hacer sin ti y te propone una lista ordenada. Con tu sí, abre cada una en su espacio de la app de [Herdr](https://herdr.dev), con `/factory:implement --persistent`. La app tiene que estar abierta. No es lo mismo que el comando `herdr` del terminal: son dos programas y no comparten sesiones.

**Tu sí es el permiso** para que cada tarea haga push, abra su PR y la fusione si la revisión no tiene dudas. Vale también para los arreglos de lo que falle al final.

- **Tres a la vez, sin límite de cola.** Se cambia con `--parallel` (hasta 6) o en `## Cola`. Cuando una se fusiona o se queda esperándote, entra la siguiente.
- **Las que chocan esperan.** Si dos tocan los mismos archivos, la segunda empieza cuando la primera ha terminado.
- **Se fusiona de una en una.** Si la rama principal ha cambiado, la PR se pone al día y se vuelve a comprobar.
- **Las iterativas no entran.** Te las enseña aparte.

**La suite completa va una vez, al final.** Si el proyecto tiene checks lentos, cada tarea se fusiona con lint, tipos, unitarios y solo los tests lentos que toca su cambio. Al vaciarse la cola, una sesión aparte pasa todo sobre la rama principal:

- **En verde:** la notificación del final lo dice y su espacio se cierra solo.
- **Con fallos:** crea una tarea por causa, 3 como mucho, con la PR sospechosa y la etiqueta `ready`, y la cola las arregla como cualquier otra: su sesión, su PR, su revisión y las mismas reglas para fusionar. Después repite solo lo que falló. No deshace ninguna PR. Un test que pasa al repetirlo cuenta como inestable, sin tarea.
- **Te avisa en rojo** si no lo consigue en 2 intentos o si tienes que decidir algo, como cuando el equivocado es el test. Los arreglos no pueden borrar, saltar ni aflojar un test para que pase.
- **Si la cola ya ha terminado o la has parado**, solo crea las tareas. Se hacen en la siguiente.
- **Si la cola se para antes** (la paras tú, fallan dos, pasan 24 horas), la pasa igual sobre lo que se haya fusionado, cuando acaban las que están en marcha. Si está quieta esperándote, a los 15 minutos de la última fusión.
- **Si fusionas después una que te esperaba**, la vuelve a pasar a los 15 minutos, una vez para todas las que fusiones seguidas. Si ya no queda quien la pase, por ejemplo tras reiniciar el Mac, esa PR pasa los checks lentos enteros antes de fusionarse.

Mientras tanto, la rama principal puede tener un fallo durante unas horas. Para volver a lo de antes en un proyecto, `Suite completa: en cada tarea` en `## Cola`. A mano, sin cola, `/factory:next suite`: enseña los fallos y pregunta antes de crear tareas.

**No empieza más tareas** si fallan dos seguidas, si te esperan cinco, si se acaba el límite de uso de Claude o tras 24 horas. Las que están en marcha siguen.

**En varios proyectos a la vez:** puedes tener una cola por repo, y cada una lleva sus propios límites. `status` enseña la de este proyecto y las que estén en marcha en otros. `stop` solo para la de este proyecto.

**Se desatasca sola.** Si una sesión pasa 30 minutos sin avanzar, la cola le escribe que mire si ya ha terminado lo que esperaba y que siga. Si con eso no arranca, te avisa: nunca pasa más de una hora parada sin que lo sepas. No escribe a una que espera un permiso o una respuesta tuya, y el mensaje no aprueba nada. Si una tarea ya está fusionada y su sesión lleva 20 minutos quieta sin cerrarse, le recuerda una vez que termine de cerrar. Si se cierra o se cuelga la propia cola, también te avisa, y `resume` la vuelve a abrir.

**En el móvil:** las tareas se abren con [Remote Control](https://code.claude.com/docs/en/remote-control), así que te avisan en la app de Claude y puedes contestar desde ahí. Si la sesión está colgada o la cola se ha caído, el aviso lo manda una sesión corta con Haiku, que se cierra sola. Una vez: ejecuta `claude --remote-control`, acepta, y activa en `/config` los dos ajustes «Push when…».

**En el Mac:** una notificación avisa cuando una te necesita y cuando acaba la cola. Con [terminal-notifier](https://github.com/julienXX/terminal-notifier), al pulsarla Herdr pasa delante con la sesión de esa tarea o, si acaba la cola, con la que la lanzó. Sin él, las notificaciones salen a nombre de «Editor de Scripts» y pulsarlas no te lleva a la sesión.

Se instala una vez. El segundo comando lo abre para que macOS te pida el permiso, porque puede no pedirlo por sí solo. `terminal-notifier -diagnose` dice si lo tiene.

```bash
brew install terminal-notifier
open -n "$(brew --prefix terminal-notifier)/terminal-notifier.app" --args -title "Prueba" -message "Acepta las notificaciones"
```

**En la barra lateral de Herdr**, el nombre de cada espacio empieza por su color, y las que te necesitan quedan fijadas arriba en la lista de agentes:

- 🔵 en marcha
- 🟣 revisando la PR
- 🔴 te espera
- ⚫ fallida
- 🟢 fusionada y ⚪ cerrada, si la sesión sigue abierta
- 🟠 la suite completa ha encontrado fallos, pero ya están en tareas y no te necesita. Si te necesita, 🔴

Los colores siguen al día después de acabar la cola, mientras quede alguna esperándote y hasta 7 días. Si reinicias el Mac, dejan de actualizarse. Puedes cambiar el resto del nombre.

**Bloque «Te esperan».** `/factory:next sidebar` lo añade a la barra lateral de Herdr, encima de los agentes. Junta lo que te espera en todos tus proyectos, primero lo que más tiempo lleva:

- Las tareas de las colas que esperan tu respuesta o han fallado, con el motivo.
- Cualquier otra sesión que te esté preguntando algo.

Al pulsar una vas a su sesión, o a la PR si la sesión ya no existe. La × la quita de la lista. El icono de Herdr en el Dock enseña cuántas hay. «Sin actualizar» quiere decir que su cola lleva más de 10 minutos sin mirar, por ejemplo tras reiniciar el Mac.

Herdr no deja cambiar su diseño principal, así que se usa una copia llamada `factory`. Los cambios que Herdr haga en la distribución del principal no llegan a la copia. Si ya usas un diseño tuyo, se añade a ese. `/factory:next sidebar off` lo quita y vuelve al principal, pero deja la copia guardada.

En el panel de la sesión que la lanzó salen todas las que te esperan, y en la pestaña Cola de cualquier sesión del proyecto, la lista entera.

**Adaptarla a un proyecto:**

```markdown
## Cola

- Tareas a la vez: 4
- Lista para hacerse sola: etiqueta `lista`
- Suite completa: `pnpm typecheck`, `pnpm test:integration` y `pnpm test:e2e`
```

- El Mac no se duerme solo mientras hay tareas en marcha, pero con la tapa cerrada sí.
- Si se cierra el espacio "Cola", no empieza ninguna más. Para seguir, `/factory:next resume`.

### `/factory:iterate`

```text
/factory:iterate
/factory:iterate el botón de guardar no se ve en móvil
/factory:iterate --model opus
```

Convierte la conversación en un coordinador hasta que digas «cierra». Es para iterar con muchos cambios pequeños. Una feature grande va mejor con `/factory:create-task` y `/factory:implement`. Solo se lanza a mano, y en una sesión nueva hay que volver a lanzarla.

#### Flujo

```text
petición → cola → un subagente cada vez → commit local → siguiente
```

- **No esperas.** Mientras un subagente trabaja puedes pedir más cosas, corregir, reordenar o preguntar.
- **Una carpeta, una escritura a la vez.** Sin worktrees ni conflictos: ves cada cambio en la app que ya tienes levantada.
- **Un commit por cambio.** «Deshaz la 3» es un `git revert`.
- **Tus cambios sin commitear no se tocan.** Si un encargo pasa por un archivo que tenías a medias, se queda sin commit y te lo dice.
- Al decir «cierra» pasa los checks completos una vez y resume lo hecho y lo pendiente.

#### Rama, y a la vez que `/factory:next`

Si estás en la rama por defecto, te sugiere crear `chore/tweaks-<fecha>` y tú decides. En cualquier otra se queda donde está.

Puedes iterar con una cola en marcha en el mismo proyecto. Sus tareas trabajan cada una en su worktree y, al fusionarse, solo actualizan tu carpeta si está en la rama por defecto. En una rama propia no la tocan: por eso no hace falta otro worktree. A cambio, las dependencias y migraciones de lo que se fusione mientras tanto quedan pendientes para cuando vuelvas, y te lo recuerda al cerrar. Si el proyecto no da una base de datos propia a cada worktree, esa sí la compartís.

#### Consumo

- Los subagentes usan `sonnet`, salvo que pases `--model`.
- La conversación principal es lo que más gasta: dos tercios en las pruebas, con Opus. Para bajarlo, cambia a Sonnet con `/model` antes de lanzarla.
- Las peticiones de la misma pantalla se juntan en un encargo, y una corrección sigue con el subagente que ya conoce el código.
- Cada cambio pasa solo los checks de lo que toca.

#### Límites

- La cola vive en la conversación: se pierde si no la retomas con `claude --resume`.
- Que el coordinador no programe es una instrucción, no un bloqueo.
- Los permisos de los subagentes aparecen en tu conversación. Para que no te interrumpan, usa el modo automático o el de aceptar ediciones.
- No hace push, ni PR, ni escribe en GitHub.

### Eventos

Cada paso deja un evento en `~/.goiblas-factory/events.db`, una base de datos SQLite común a todos tus proyectos. Sirven para el retro semanal. No salen de tu máquina.

| Evento | Cuándo |
|--------|--------|
| `task.started` | Se entiende la petición |
| `task.drafted` | Se enseña el primer borrador |
| `task.created` | Se crea la issue |
| `task.discarded` | Se descarta por duplicada, por vaga o porque no la quieres |
| `task.failed` | GitHub devuelve un error |
| `implement.started` | Empieza la implementación |
| `implement.routed` | Se elige camino, con el motivo. Otra vez si hubo que cambiarlo |
| `implement.trial` | Quién construye una tarea de la prueba de modelo: Sonnet o el modelo de la sesión |
| `implement.round` | Cada ronda: fallos nuevos, arreglados, descartados y abiertos |
| `implement.finding` | Uno por fallo: gravedad, categoría y si era real |
| `implement.check` | Un check que falló alguna vez: causa e intentos |
| `implement.decision` | Una decisión: confianza, si se deshace, si te la preguntó y si elegiste lo que recomendaba |
| `implement.finished` | Por qué paró, rondas, criterios con prueba, dudas y cuántas cosas no sabías |
| `implement.corrected` | Lo que cambias tú después |
| `review.started` | Empieza la revisión, con el tamaño de la PR |
| `review.round` | Cada ronda de arreglos: fallos nuevos, arreglados, descartados y abiertos |
| `review.finding` | Uno por fallo: gravedad, categoría, cómo se encontró, si se demostró y si era real o hubo desacuerdo |
| `review.probe` | Uno por tipo de prueba, también si se descartó o no encontró nada |
| `review.followup` | Una revisión pendiente para después del despliegue |
| `review.decided` | La decisión y sus motivos |
| `review.corrected` | Lo que dice tu respuesta: si hizo bien en avisarte, si sobraba o si se le escapó algo |
| `review.merged` | Se fusiona, y si hizo falta tu confirmación |
| `review.closed` | Se cierra la sesión, con o sin Herdr |
| `review.failed` | Falla un paso con GitHub |
| `followup.started` | Empieza una revisión tras el despliegue, y con cuánto retraso |
| `followup.finished` | Cómo ha ido, y si ha creado una tarea |
| `bug.escaped` | Un bug que trajo una PR ya fusionada: cuál, a los cuántos días y quién debió verlo |
| `agent.finished` | Lo que ha gastado y tardado cada agente |
| `run.interrupted` | La sesión se para por un límite de uso, un error, la cuenta o un permiso |
| `pr.outcome` | Qué ha sido de una PR: fusionada, cerrada o revertida. Lo mira el retro |
| `audit.started`, `audit.finished` | Una revisión del producto: flujos, problemas encontrados, desmontados y aceptados |
| `audit.finding` | Uno por problema enseñado: categoría, impacto y si lo aceptaste |
| `next.started`, `next.discarded` | Se miran las tareas listas, y si al final no se hace nada |
| `next.queued` | La lista que apruebas: tamaño, límites y qué cambiaste de la propuesta |
| `next.finished` | Cómo acaba la cola: fusionadas, esperándote, fallidas, horas y por qué paró |
| `next.suite` | Cómo ha ido la suite completa del final, sobre cuántas PR y tras cuántos intentos de arreglarla |
| `retro.started`, `retro.finished` | Un retro, con cuántas tareas y propuestas |
| `retro.proposed` | Un cambio propuesto y si lo aceptaste |
| `retro.measured` | Si ese cambio funcionó |

- Un `task.drafted` sin nada después es una tarea abandonada.
- Todos llevan proyecto, sesión, esfuerzo, versión de Claude Code y versión del flujo: una huella del contenido de las skills, los agentes y los workflows, para comparar antes y después de un cambio.
- Duración y tokens se cuentan desde el mensaje con el que lanzas cada fase y son acumulados: no los sumes entre eventos de la misma ejecución. La excepción es `agent.finished`, que lleva solo lo de ese agente.
- Las rondas de la implementación se guardan juntas al terminar, así que no se sabe cuánto gastó cada una.
- La duración incluye el tiempo que tardas en contestar, que también va aparte en `waiting_ms`. Lo que tardas en aceptar un permiso no se puede separar.
- `run.interrupted` sale de los hooks del plugin. Se ejecutan en todas las sesiones, pero no apuntan nada si no hay una ejecución de `factory` abierta.
- Los tokens salen de las transcripciones de Claude Code, cuyo formato es interno y puede cambiar. Si no se pueden leer, quedan como desconocidos, no como cero.
- El recuento se hace al guardar el evento, así que no incluye la respuesta que Claude escribe justo después.

**Permisos.** Lo que una skill puede hacer sin preguntar dura hasta tu siguiente mensaje. Después, fuera del modo automático, Claude Code pide permiso para guardar cada evento. Si lo deniegas, falta ese evento. Para que no pregunte, añade esta regla a `permissions.allow` en `~/.claude/settings.json`, con la ruta que salga en la pregunta y un `*` en el lugar de la versión:

```json
"Bash(node \"<ruta>/factory/*/scripts/event.mjs\" record *)"
```

Para verlos, desde la carpeta de este repo:

```bash
node plugins/factory/scripts/event.mjs list
```

Para borrarlos, elimina `~/.goiblas-factory/events.db`. En esa carpeta también está el temporizador: quítalo antes con `/factory:followup uninstall`. `FACTORY_HOME` cambia la carpeta.

### Requisitos

- `gh` con sesión iniciada.
- Node 22.13 o posterior, por el SQLite que trae incluido.

## Desarrollo

```bash
bash scripts/ci-checks.sh               # lanza las mismas comprobaciones que el CI
claude --plugin-dir ./plugins/goiblas   # carga el plugin sin instalarlo
claude --plugin-dir ./plugins/factory
```

Dentro de una sesión, `/reload-plugins` recarga los cambios.

### Comprobaciones

`.github/workflows/validate.yml` ejecuta `scripts/ci-checks.sh` en cada PR y en cada push a `main`:

- `check-references.mjs`: falla si una mención `<plugin>:<nombre>` apunta a una skill, un agente o un workflow que no existe. Por ejemplo, al renombrar una skill sin actualizar las que la llaman.
- Los tests de los scripts y los workflows de `factory`, y los del panel lateral con `claude plugin test`.
- `claude plugin validate` de los plugins y del marketplace. Va sin `--strict` porque ese modo falla por no tener `version`, y no la ponemos a propósito.

Para añadir una comprobación, añádela a `ci-checks.sh`. El workflow la recoge solo.

## Estructura

```text
.claude-plugin/marketplace.json     lista de plugins del marketplace
.github/workflows/validate.yml      CI: lanza scripts/ci-checks.sh
scripts/ci-checks.sh                todas las comprobaciones del repo
scripts/check-references.mjs        comprueba las menciones <plugin>:<nombre>
plugins/goiblas/
  .claude-plugin/plugin.json        manifiesto del plugin
  skills/create-issue/SKILL.md      registra una petición como issue de GitHub
  skills/implement/SKILL.md         orquesta la implementación de una tarea
  skills/implement-batch/SKILL.md   orquesta varias issues en paralelo, hasta la fusión
  skills/review-pr/SKILL.md         orquesta la revisión de una PR
  skills/discovery/SKILL.md         explora una idea y publica un Artifact
  skills/local-qa/SKILL.md          prueba la app en localhost con Chrome
  skills/dependency-bump/SKILL.md   analiza una subida de dependencias
  agents/task-executor.md           agente que implementa y arregla
  agents/task-reviewer.md           agente que revisa lo que hacen implement e implement-batch
  agents/pr-reviewer.md             agente que revisa una PR
plugins/factory/
  .claude-plugin/plugin.json        manifiesto del plugin
  .codex-plugin/plugin.json         el mismo, para Codex
  codex/instructions.md             cómo se sigue cada skill en Codex
  codex/hooks.json                  el hook que se usa en Codex
  skills/*/agents/openai.yaml       hace que Codex solo las lance a mano
  skills/init/SKILL.md              prepara un proyecto para el flujo
  skills/create-task/SKILL.md       crea una tarea como issue de GitHub
  skills/create-task/types.md       los seis tipos, con sus criterios y plantillas
  skills/implement/SKILL.md         lleva una tarea hasta una rama lista para revisar
  skills/implement/persistent.md    qué cambia cuando trabaja sin ti
  skills/implement/types.md         qué cambia según el tipo de tarea
  skills/implement/plan-format.md   formato del plan y entrada de los workflows
  skills/implement/run-format.md    formato del resultado, del que sale la PR
  skills/implement/run-app.md       cómo levanta la app cuando dices «levántala»
  skills/review/SKILL.md            revisa una PR y decide si fusionar
  skills/review/judgement.md        con qué criterio te avisa
  skills/review/review-format.md    formato del resultado de una revisión
  skills/review/closing.md          qué se hace cuando la PR está fusionada o cerrada
  skills/followup/SKILL.md          revisa algo cuando ya está en producción
  skills/retro/SKILL.md             revisa el flujo y propone cambios
  skills/audit/SKILL.md             revisa el producto y propone tareas
  skills/audit-tests/SKILL.md       audita los tests y propone cuáles recortar o añadir
  skills/next/SKILL.md              elige qué hacer ahora y lanza la cola
  skills/next/suite.md              la suite completa del final
  skills/iterate/SKILL.md           reparte cambios pequeños a subagentes, de uno en uno
  workflows/plan-options.js         tres planes en paralelo y se elige uno
  workflows/build.js                construir, comprobar y arreglar por rondas
  agents/planner.md                 agente que escribe o compara planes
  agents/builder.md                 agente que construye
  agents/reviewer.md                agente que comprueba si se cumple la tarea
  agents/plan-checker.md            agente que busca lo que no sabes del cambio
  agents/pr-reviewer.md             agente que intenta romper la PR y da el veredicto
  agents/visual-checker.md          agente que mira la app en los tamaños que tocan
  agents/product-auditor.md         agente que usa la app y busca dónde se tropieza
  agents/fixer.md                   agente que arregla los fallos
  hooks/panel.js                    dibuja el panel lateral
  herdr/factory-waiting/            bloque «Te esperan» de la barra lateral de Herdr
  scripts/panel.mjs                 escribe lo que enseña el panel
  scripts/create-task.mjs           crea la issue y registra el evento
  scripts/implement.mjs             escribe el texto de la PR y registra los eventos
  scripts/review.mjs                decide, comenta, espera tu respuesta y fusiona
  scripts/close.mjs                 limpia y cierra la sesión de Herdr
  scripts/apps.mjs                  para la app que ha dejado levantada una sesión y dice si cabe otra
  scripts/checks.mjs                lanza un check y no lo repite con el mismo código
  scripts/test-report.mjs           dónde se va el tiempo de una suite
  scripts/mutation-report.mjs       qué protege cada test y qué se pierde al quitarlo
  scripts/retro.mjs                 cuentas del retro y su programación
  scripts/hook.mjs                  apunta las interrupciones
  hooks/hooks.json                  cuándo se llama a ese script
  scripts/followup.mjs              cola de revisiones tras el despliegue y su temporizador
  scripts/next.mjs                  cola de tareas en varias sesiones
  scripts/codex.mjs                 agentes, workflows y espera de la PR en Codex
  scripts/lock.mjs                  un comando cada vez en la carpeta principal
  scripts/event.mjs                 registra y lista eventos
  scripts/lib/harness.mjs           en qué programa corre una sesión y cómo se abre otra
  scripts/lib/codex-agent.mjs       lanza un agente en Codex
  scripts/lib/codex-sessions.mjs    qué agentes y qué tarea tiene cada sesión de Codex
  scripts/lib/codex-usage.mjs       tokens, esperas y cortes de una sesión de Codex
  scripts/lib/panel.mjs             qué enseña el panel en cada momento
  scripts/lib/try-links.mjs         dónde se puede probar la app
  scripts/lib/shots.mjs             las capturas del panel
  scripts/lib/apps.mjs              qué carpetas mira al parar la app
  scripts/lib/room.mjs              si el ordenador puede con otra copia de la app
  scripts/lib/processes.mjs         qué procesos ha dejado en marcha una sesión
  scripts/lib/queue-view.mjs        qué enseña su pestaña Cola
  scripts/lib/run.mjs               qué cuenta como duda
  scripts/lib/trial.mjs             prueba de modelo en las tareas rápidas
  scripts/lib/queue.mjs             cuándo empieza, espera o se para cada tarea
  scripts/lib/decision.mjs          reglas para fusionar
  scripts/lib/batches.mjs           si una cola pasará la suite completa después
  scripts/lib/checks.mjs            qué checks han pasado y con qué código
  scripts/lib/comment.mjs           comentario de la PR
  scripts/lib/gh.mjs                llamadas a gh
  scripts/lib/catalog.mjs           catálogo de eventos
  scripts/lib/store.mjs             base de datos SQLite local
  scripts/lib/usage.mjs             tokens de una sesión
  scripts/lib/flow-version.mjs      huella de skills, agentes y workflows
  tests/                            tests de los scripts y los workflows
```
