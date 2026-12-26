# Formato de `review.json`

Lo leen el script que decide y el que escribe el comentario. Si algo no cumple el formato, el script dice qué es.

```json
{
  "pr": 42,
  "repo": "owner/repo",
  "task": 12,
  "taskType": "feature",
  "headSha": "commit revisado, completo",
  "summary": "Una o dos frases: qué hace la PR y en qué estado queda.",
  "rounds": 2,
  "stuck": false,
  "hasCi": true,
  "reversible": true,
  "localChecks": { "lint": "pass", "typecheck": "pass", "test": "pass" },
  "ui": { "changed": true, "viewports": ["mobile", "tablet", "desktop"] },
  "criteria": [
    { "text": "El cupón se aplica a cada producto", "evidence": "test", "proof": "cart.test.ts, caso de dos productos iguales" }
  ],
  "findings": [
    { "id": "F1", "title": "El total sale en blanco sin dirección", "severity": "critical", "category": "bug", "status": "fixed", "rounds": 1 }
  ],
  "points": [
    {
      "title": "Resumen del carrito en móvil",
      "needs": "look",
      "reason": "taste",
      "where": "/carrito, a 390 px de ancho",
      "question": "¿Te vale que el total fijo tape parte del último producto?",
      "recommendation": "Dejar margen abajo, porque así se ve siempre entero.",
      "media": [{ "path": "/ruta/absoluta/carrito-movil.png", "label": "Carrito en móvil" }]
    }
  ]
}
```

- `task` y `taskType`: quítalos si la PR no tiene issue. `taskType` es `bug`, `feature`, `technical`, `performance`, `research` o `iterative`.
- `localChecks`: `pass`, `fail`, `not-run` si no se pudo ejecutar, o `none` si el proyecto no lo tiene.
- `ui.viewports`: solo los tamaños que `visual-checker` dio por mirados.
- `criteria`: todos. `evidence` es `test`, `measure`, `screenshot`, `video`, `command` o `none`. `none` si nadie lo ha comprobado, aunque el código parezca correcto.
- `findings`: todos los de la revisión, con su último estado: `open`, `fixed` o `discarded`. `severity` es `critical`, `important` o `minor`. `rounds` es cuántas rondas costó.
- `points`: los de `judgement.md`, del más al menos importante. `needs` es `look` o `decision`. `reason` es `unrequested`, `unverified`, `impact`, `taste`, `doubt` o `project-rule`.
- `reversible`: `false` si revertir la PR no arregla lo que haga.

Sin claves, datos personales ni rutas de la máquina en los textos: acaban en la PR. Las rutas van solo en `media.path`.
