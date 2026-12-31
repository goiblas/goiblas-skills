# Tipos de tarea

Cada sección dice qué no puede faltar, cómo son los criterios y la plantilla del cuerpo. En todas, `## Notas` va al final y solo si hay algo que poner.

## Bug

- **No puede faltar:** qué pasa, qué debería pasar y cómo se reproduce.
- **Criterios:** los pasos que fallaban ya funcionan, y se ha comprobado que antes fallaban. Los dos van siempre. Si hace falta un test que se quede lo decide quien lo arregla.
- **Si no se sabe reproducir**, no inventes los pasos. Di en Contexto cuándo aparece y quita esa sección. El primer criterio pasa a ser "Se conocen los pasos que lo provocan y están anotados en la tarea".

```markdown
## Contexto

<1–3 frases: a quién afecta y desde cuándo, si se sabe.>

## Pasos para reproducir

1. <punto de partida: usuario, datos, pantalla>
2. <acción>

## Esperado y actual

- **Esperado:** <qué debería pasar>
- **Actual:** <qué pasa>

## Criterios de aceptación

- [ ] <el resultado correcto al repetir los pasos>
- [ ] El fallo se ha reproducido antes del arreglo y ya no ocurre al repetir lo mismo
```

## Mejora

- **No puede faltar:** qué se podrá hacer que hoy no se puede, o qué se verá distinto.
- **Criterios:** un comportamiento por criterio, que se comprueba usando la app y sin leer el código.
- **Si es diseño visual**, enlaza el Figma en Notas. Sin diseño ni descripción concreta de cómo debe quedar, es Iterativa.

```markdown
## Contexto

<1–3 frases: qué falta hoy y por qué importa.>

## Criterios de aceptación

- [ ] <comportamiento que se ve en la app, en presente>
```

## Técnica

- **No puede faltar:** el estado final, descrito de forma que se pueda comprobar.
- **Criterios:** se comprueban con un comando o mirando el repo: "`useCart` ya no importa nada de `legacy/`", "el CI pasa con Node 24". El último es siempre que el usuario final no nota ningún cambio.

```markdown
## Contexto

<1–3 frases: qué problema da hoy y qué se gana.>

## Criterios de aceptación

- [ ] <estado final comprobable>
- [ ] No cambia nada para quien usa la app
```

## Rendimiento

- **No puede faltar:** qué métrica, en qué pantalla o proceso, el objetivo y cómo se mide.
- **Criterios:** la métrica pasa de X a Y, medida igual antes y después.
- **Si no se conoce el valor actual**, no lo inventes: escribe "sin medir" y añade como primer criterio "El valor actual está medido y anotado en la tarea".
- **Si no hay objetivo**, propón uno en las preguntas. Para carga web sirven los umbrales de Core Web Vitals. Di que es una propuesta.

```markdown
## Contexto

<1–3 frases: dónde se nota y a quién afecta.>

## Métrica

- **Qué:** <métrica y pantalla o proceso>
- **Cómo se mide:** <herramienta, dispositivo, red y entorno>
- **Hoy:** <X, o "sin medir">
- **Objetivo:** <Y>

## Criterios de aceptación

- [ ] <métrica> pasa de <X> a <Y> medida de la misma forma
```

## Investigación

- **No puede faltar:** una pregunta que admite respuesta, y qué decisión depende de ella.
- **Criterios:** termina en una decisión escrita y en las tareas que salen de ella. Si no hay que hacer nada, en el motivo. Los dos criterios de la plantilla van siempre.
- Las tareas que salgan se enseñan en una lista y se crean cuando el usuario las confirma. Eso pasa al trabajar la investigación, no ahora.

```markdown
## Pregunta

<Una sola: "¿Se puede X sin perder Y?">

## Contexto

<1–3 frases: qué decisión depende de esto, y qué está ya decidido.>

## Criterios de aceptación

- [ ] Hay una decisión escrita en la tarea, con las pruebas que la apoyan
- [ ] Está la lista de tareas que salen de ella, o el motivo para no hacer nada
```

## Iterativa

- **No puede faltar:** la zona del producto, qué molesta hoy y qué no se puede tocar. Si no hay nada intocable, escribe "Nada en particular".
- **Criterios:** no los inventes. Se escriben al cerrarla, con lo que se haya acordado por el camino. La acepta el usuario.
- No propongas soluciones en el borrador, aunque se te ocurran. Lo que el usuario ya haya sugerido va en Notas como idea, no como requisito.

```markdown
## Zona

<pantalla o parte del producto>

## Qué molesta hoy

<1–3 frases, con las palabras del usuario>

## Qué no se puede tocar

- <límite>

## Criterios de aceptación

Se escriben al cerrar la tarea, con lo acordado en cada ronda.

- [ ] El usuario ha dado el resultado por bueno
```
