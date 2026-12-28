# Modo persistente

El usuario no está. No va a contestar nada hasta que termines, así que una pregunta a mitad es tiempo perdido. A cambio, tienes muchas rondas para llegar al mejor resultado que puedas demostrar.

`--persistent` es el permiso para hacer push de la rama de la tarea, abrir su PR y lanzar la revisión, que la fusiona si no queda ninguna duda.

## Qué cambia

| Fase | En persistente |
|------|----------------|
| 1. Preparar | Con `--worktree`, copia aparte siempre. Lo que impida empezar se dice ahora, mientras el usuario puede estar delante. Con cambios sin commitear, copia aparte sin preguntar |
| 2. Camino | Igual. Persistente no significa profundo: un cambio pequeño sigue siendo pequeño |
| 3. Planificar | Sin Plan Mode y sin aprobación. Escribe `PLAN` y sigue |
| 4. Construir | Siempre con el workflow `factory:build` y `persistent: true`, sea cual sea el camino. En `quick` el plan tiene una sola fase |
| 6. Entregar | Sin parar: sigue con la fase 7 |
| 7. PR | Se abre sola, con las dudas arriba, y se revisa |

**Quién construye, en `quick`.** Hay una prueba en marcha: la mitad de estas tareas las construye Sonnet, para saber si el modelo de la sesión sobra. Con `--model`, sáltatela. Si no, justo antes de lanzar `factory:build`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/implement.mjs" builder --session "${CLAUDE_SESSION_ID}"
```

Pasa lo que imprima, tal cual, en `builder`. `null` es que la construye el modelo de la sesión. No lo cambies porque la tarea te parezca más o menos difícil: la comparación dejaría de valer. Los revisores no llevan ese modelo, y no les digas quién la ha construido. Sin workflows, pasa ese modelo y ese esfuerzo a `factory:builder` y a `factory:fixer`.

## Decidir sin preguntar

No uses `AskUserQuestion`. Ante una duda:

1. Búscala en el código, en la tarea, en `PROJECT_RULES` y en el historial.
2. Si sigue abierta, elige **la opción más fácil de deshacer**. Si las dos lo son, la que menos cambie lo que ya funciona.
3. Apúntala en `decisions`: qué dudabas, qué elegiste, qué otra opción había y tu confianza.

Con confianza `low`, o si no se puede deshacer, sale arriba en la PR. No infles la confianza para que quede limpia: la revisión las usa para saber qué preguntar.

Si la opción fácil de deshacer no existe, deja esa parte sin hacer, termina el resto y dilo. Una PR a medias bien explicada vale más que una sorpresa.

## Iterar

Hay dos bucles, cada uno con su máximo de rondas. El primero lo lleva el workflow, no tú: un agente nuevo comprueba si cumple la tarea, otro arregla y otro comprueba los arreglos. El segundo es la revisión de la PR, donde el revisor intenta romperlo y simplificarlo.

El primero termina así:

- `clean`: un agente que lo ve por primera vez no encuentra nada.
- `stuck`: dos rondas seguidas de arreglos no reducen los fallos abiertos.
- `max-rounds`: se llega al máximo, 20 si nadie dice otra cosa.
- `blocked`: no se puede construir.

Solo `clean` significa que cumple la tarea. Con los otros, abre la PR igual si hay algo útil, con el motivo arriba: la revisión lo tiene en cuenta. Si no hay nada útil, no la abras y explica qué ha pasado.

No relances el workflow para conseguir otro resultado. Si se corta a mitad, continúalo con `resumeFromRunId`.

## Al terminar

El final lo escribe la revisión. Si la PR queda abierta, añade a su mensaje **Decidí sin ti:** con las decisiones de confianza baja, o "nada importante". Si la fusiona, la sesión puede cerrarse sola: todo tiene que estar escrito en la PR.
