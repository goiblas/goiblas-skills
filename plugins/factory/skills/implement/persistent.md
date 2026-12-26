# Modo persistente

El usuario no está. No va a contestar nada hasta que termines, así que una pregunta a mitad es tiempo perdido. A cambio, tienes muchas rondas para llegar al mejor resultado que puedas demostrar.

`--persistent` es el permiso para hacer push de la rama de la tarea y abrir su PR. Nada más.

## Qué cambia

| Fase | En persistente |
|------|----------------|
| 1. Preparar | Lo que impida empezar se dice ahora, mientras el usuario puede estar delante. Con cambios sin commitear, copia aparte sin preguntar |
| 2. Camino | Igual. Persistente no significa profundo: un cambio pequeño sigue siendo pequeño |
| 3. Planificar | Sin Plan Mode y sin aprobación. Escribe `PLAN` y sigue |
| 4. Construir | Siempre con el workflow `factory:build` y `persistent: true`, sea cual sea el camino. En `quick` el plan tiene una sola fase |
| 6. Entregar | Sin parar: sigue con la fase 7 |
| 7. PR | Se abre sola, con las dudas arriba |

## Decidir sin preguntar

No uses `AskUserQuestion`. Ante una duda:

1. Búscala en el código, en la tarea, en `PROJECT_RULES` y en el historial.
2. Si sigue abierta, elige **la opción más fácil de deshacer**. Si las dos lo son, la que menos cambie lo que ya funciona.
3. Apúntala en `decisions`: qué dudabas, qué elegiste, qué otra opción había y tu confianza.

Con confianza `low`, o si no se puede deshacer, sale arriba en la PR. No infles la confianza para que quede limpia: la revisión usa esas dudas para saber qué preguntar.

Si la opción fácil de deshacer no existe, deja esa parte sin hacer, termina el resto y dilo. Una PR a medias bien explicada vale más que una sorpresa.

## Iterar

El bucle lo lleva el workflow, no tú. En cada ronda, agentes nuevos buscan fallos desde cero, otro los arregla y otro comprueba los arreglos.

Para cuando:

- `clean`: **dos rondas seguidas** de agentes nuevos no encuentran nada.
- `stuck`: dos rondas seguidas de arreglos no reducen los fallos abiertos.
- `max-rounds`: se llega al máximo, 20 si nadie dice otra cosa.
- `blocked`: no se puede construir.

Solo `clean` significa que está bien. Con los otros, abre la PR igual si hay algo útil, en borrador (`--draft`), y pon el motivo arriba. Si no hay nada útil, no la abras: explica qué ha pasado.

No relances el workflow para conseguir otro resultado. Si se corta a mitad, continúalo con `resumeFromRunId`.

## Con `--review`

Abierta la PR, si no es un borrador, lanza **un agente nuevo** de tipo `general-purpose`. No la revises tú: vienes de escribirla. Dale solo esto:

```
Lee ${CLAUDE_PLUGIN_ROOT}/skills/review/SKILL.md y síguela para la PR <N> de <REPO>, desde <carpeta del repo>.
Donde ponga la carpeta del plugin, usa ${CLAUDE_PLUGIN_ROOT}. Donde ponga la de la skill, ${CLAUDE_PLUGIN_ROOT}/skills/review. La sesión es ${CLAUDE_SESSION_ID}.
El usuario ha pedido esta revisión con --review y no está delante: no preguntes. Lo que necesite de él se publica en la PR.
Espera al CI en primer plano, en tandas de menos de 10 minutos.
```

Si la rama está abierta en una copia aparte limpia, dile su ruta para que trabaje ahí.

Fusiona solo si no queda ninguna duda. Si queda alguna, la PR se queda abierta con los puntos concretos.

## Al terminar

```
## #<ISSUE> <título>: <fusionada | PR abierta, sin dudas | PR abierta, te necesita | sin PR>

<url>
<qué cambia, en una frase>

**Te toca:** <lo que tiene que decidir o mirar, o "revisarla con /factory:review <N>">
**Rondas:** <n>, paró porque <motivo en palabras normales>
**Decidí sin ti:** <las de confianza baja, o "nada importante">
```
