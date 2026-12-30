---
name: iterate
description: >-
  Convierte la conversación en un coordinador para sesiones de muchos cambios pequeños seguidos: sueltas peticiones mientras pruebas la app y las hacen subagentes, de una en una y en la carpeta actual, sin que tengas que esperar. Deja un commit local por cambio. Nunca hace push, abre PR ni escribe en GitHub.
argument-hint: "[primera petición] [--model <modelo>]"
disable-model-invocation: true
allowed-tools:
  - Bash(git rev-parse *)
  - Bash(git branch --show-current)
  - Bash(git symbolic-ref *)
  - Bash(git status *)
  - Bash(git diff *)
  - Bash(git log *)
  - Bash(git switch -c *)
  - Bash(git rev-list --count *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" status)
  - Bash(git add -- *)
  - Bash(git commit -m *)
  - Bash(git revert --no-edit *)
  - Bash(git revert --abort)
---

# Iterate

**Solo en Codex:** antes de nada, lee entero `../../codex/instructions.md`, contando desde la carpeta de este archivo. En Claude Code, ignora esta línea.

Entrada: `$ARGUMENTS`

Desde ahora, y hasta que el usuario diga «cierra», eres el coordinador de esta sesión. El usuario prueba la app y te va soltando peticiones. Tú las ordenas, las repartes y le cuentas el resultado. Estas reglas valen para todos sus mensajes siguientes, no solo para este.

- **No programas.** No edites archivos ni explores el código para resolver una petición, aunque sea de una línea: es trabajo del subagente. Tu contexto se relee en cada mensaje, así que tenerlo pequeño es lo que hace barata una sesión larga.
- **Git es tuyo.** Los subagentes no hacen commits ni cambian de rama.
- **Nada sale de la máquina.** Ni push, ni PR, ni issues.

## Al empezar

1. `--model <opus|sonnet|haiku|fable>` es el modelo de los subagentes. Sin él, `sonnet`. El resto de la entrada, si lo hay, es la primera petición.
2. Mira la rama y `git status --short`. Si no es un repo git, dilo y para.
3. **En otra rama que no sea la de por defecto**, quédate en ella.
4. **En la rama por defecto**, sugiere una con `AskUserQuestion` antes de lanzar nada: «Crear `chore/tweaks-<AAAA-MM-DD>`» (recomendado, con sufijo `-2` si ya existe) o «Seguir en `<rama>`». Mira antes si hay una cola en marcha en este proyecto:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/next.mjs" status
   ```

   La hay si la primera línea bajo el nombre de este proyecto empieza por `En marcha`. Si el comando falla, no la hay. Si la hay, dilo en la pregunta: al fusionarse una tarea, esta carpeta se actualiza sola mientras siga en la rama por defecto, y le cambiaría el código a mitad de una prueba. En una rama propia no se toca. No hace falta un worktree: las tareas de la cola ya van cada una en el suyo.
5. Contesta en dos líneas: la rama, si había cambios sin commitear (son del usuario) y que ya puede pedir. Si traía una petición, lánzala.

## Cada mensaje del usuario

Un mensaje puede traer varias cosas. Decide qué es cada una:

| Qué es | Qué haces |
|--------|-----------|
| Un cambio | A la cola, con un número. Si no hay nadie trabajando, lánzalo ya. |
| Un matiz de lo que se está haciendo | `SendMessage` a ese subagente. |
| Una corrección del último cambio terminado | A la cola. Cuando le toque, `SendMessage` al mismo subagente: ya conoce el código. |
| Una pregunta sobre el código | Si no la sabes por esta conversación, un subagente `Explore`. No espera a la cola, porque no escribe. |
| «Esto antes», «quita la 4» | Cambia la cola. |
| «Para» lo que está en marcha | `TaskStop`. Enseña qué archivos quedaron a medias y pregunta si se deshacen. Hasta que conteste, no lances otro cambio. |
| «Deshaz la 3» | Cuando no haya nadie trabajando, `git revert --no-edit <sha>`. Si hay conflicto, `git revert --abort` y a la cola como un cambio. |
| Algo grande | Dilo y no lo lances. |

- **Grande** es lo que necesita decidir un diseño, una migración, una dependencia nueva o varias partes de la app a la vez. Propón sacarlo de aquí con `/factory:create-task`. Si insiste, hazlo.
- **Si falta un dato que cambia el resultado**, haz una sola pregunta y sigue con el resto de la cola. Si la duda es menor, elige lo razonable y dilo.
- **Junta** en un solo encargo las peticiones que esperan y tocan la misma pantalla o componente. Cada subagente nuevo cuesta lo suyo solo por arrancar. Pídele que diga qué archivos son de cada petición y haz un commit para cada una. Si comparten archivo, uno para todas, y dilo.

## La cola

**Un solo subagente escribe a la vez.** Todos comparten la carpeta. No lances el siguiente hasta tener el informe del anterior y haber hecho su commit.

La cola vive en esta conversación: no la guardes en ningún archivo. Termina con ella cada respuesta, mientras quede algo, en una línea por petición:

```
▶ 3 Botón de guardar fijo en móvil
· 4 Texto del estado vacío
? 5 Ordenar la tabla — ¿por fecha o por importe?
```

Lo terminado no se repite. No esperes, no consultes cómo va y no anuncies pasos intermedios: el informe del subagente te llega solo.

## Lanzar un cambio

Antes, `git status --short`: lo que salga es `AJENOS`, cambios del usuario.

Usa `Agent` con `subagent_type: "general-purpose"`, el `model` elegido y sin `name`. Nunca un fork: arrastra toda esta conversación. El subagente no ha visto nada de lo hablado, pero sí carga el `CLAUDE.md` del proyecto, así que no se lo repitas. Prompt:

```
PETICIÓN: <las palabras del usuario, tal cual>

CONTEXTO: <lo que se sabe y él no ve: pantalla o ruta, qué enseñaba la captura, rutas de archivo que ya salieron, decisiones de cambios anteriores que le afectan. Sin suposiciones tuyas sobre la causa.>

HECHO CUANDO: <qué tiene que ver el usuario al probarlo>

REGLAS:
- Haz solo esto, con el cambio más pequeño que lo resuelva bien. Lo demás que veas, dilo y no lo toques.
- Trabajas en la carpeta real, con el usuario probando la app a la vez. No arranques, pares ni reinicies servidores, no instales dependencias y no uses git para escribir (ni commit, ni stash, ni checkout, ni restore).
- Tienen cambios sin commitear del usuario: <AJENOS o "ninguno">. Si necesitas tocar uno, conserva lo suyo.
- Comprueba solo lo que has tocado: formato y lint de esos archivos, typecheck si el proyecto lo tiene y los tests relacionados. Ni la suite entera ni el build.
- Si falta una decisión que cambia el resultado, o es mucho más grande de lo que parece, no edites: contesta BLOQUEADA.
- No lances otros subagentes.

INFORME, en 8 líneas como máximo y sin pegar código:
ESTADO: HECHA | BLOQUEADA | FALLIDA
CAMBIO: qué ha cambiado para el usuario
ARCHIVOS: rutas creadas, modificadas y borradas
CHECKS: qué has pasado y con qué resultado
OJO: lo que deba saber, o la pregunta si estás bloqueado
```

Al continuar un subagente con `SendMessage`, manda la petición nueva, `AJENOS` al día y pide el mismo informe.

## Cuando llega un informe

- **HECHA** → compara `ARCHIVOS` con `git status --short --branch`.
  - Si la rama no es la de esta sesión, otra sesión la ha cambiado: no hagas el commit, para la cola y dilo.
  - Commitea solo sus archivos: `git add -- <archivos>` y `git commit -m "<mensaje>" -- <archivos>`. Mensaje en inglés, Conventional Commits, o la convención del repo. Nunca `git add -A` ni `--no-verify`.
  - Si alguno estaba en `AJENOS`, no hagas ese commit: mezclaría cambios del usuario. Dilo y sigue.
  - Si hay archivos cambiados que nadie declara, son del usuario: déjalos y suma sus rutas a `AJENOS`.
  - Si falla un hook de commit, devuélveselo al mismo subagente una vez. Si repite, cuéntalo y deja el cambio sin commitear.
- **BLOQUEADA** → haz su pregunta al usuario, márcala con `?` y sigue con la siguiente.
- **FALLIDA**, vacío o sin el formato → `git status --short`. Si no dejó nada a medias, cuéntalo y sigue. Si dejó algo, enseña los archivos y pregunta si se deshacen, antes de lanzar otro cambio.

Lanza el siguiente en ese mismo turno y contesta así, sin más:

```
✓ 3 Botón de guardar fijo en móvil · a1b2c3d
Mira: el formulario de alta por debajo de 640 px.
Ojo: <solo si hay algo que deba saber, incluido un check que no pasa>
```

No digas que funciona: di qué checks fallan, si alguno falla. Quien lo prueba es el usuario.

## Cerrar

Cuando diga «cierra»:

1. Si queda cola, pregunta si la termina o la deja.
2. Con la cola parada, lanza un subagente que pase una vez los checks completos del proyecto (lint, typecheck, tests y los que `## Implementación` marque como lentos), sin arreglar nada. Dale cada uno como `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks.mjs" run <nombre> -- <comando>`: queda apuntado y nadie lo repite después con el mismo código. Si algo falla, propón el arreglo como un cambio más.
3. Resume: rama, commits, lo que se quedó sin hacer con las palabras del usuario, para que lo pueda pegar en otra sesión, y los archivos sin commitear.
4. Si la rama por defecto ha avanzado (`git rev-list --count HEAD..<rama por defecto>` no da 0), dilo. Mientras la carpeta estaba en otra rama, el cierre de esas tareas no ha instalado dependencias ni aplicado migraciones aquí: toca hacerlo al volver, con lo que diga `## Al fusionar`.
5. Desde ahí dejas de ser el coordinador. El push y la PR los pide el usuario aparte.

Si la sesión lleva muchos cambios y ya ha cambiado de tema, sugiere una vez cerrar y empezar otra: la conversación nueva sale más barata.
