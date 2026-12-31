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
  "mergePolicy": "auto",
  "localChecks": { "lint": "pass", "typecheck": "pass", "test": "pass" },
  "ui": { "changed": true, "viewports": ["mobile", "tablet", "desktop"] },
  "criteria": [
    { "text": "El cupón se aplica a cada producto", "evidence": "test", "proof": "cart.test.ts, caso de dos productos iguales" }
  ],
  "findings": [
    { "id": "F1", "title": "El total sale en blanco sin dirección", "severity": "critical", "category": "bug", "status": "fixed", "rounds": 1, "foundBy": "edge-test", "proven": true, "missedBy": "implement" }
  ],
  "probes": [
    { "name": "edge-test", "result": "ran", "findings": 1 },
    { "name": "mutation", "result": "skipped", "why": "no hay lógica delicada", "findings": 0 }
  ],
  "points": [
    {
      "title": "Resumen del carrito en móvil",
      "needs": "look",
      "reason": "taste",
      "where": "/carrito, a 390 px de ancho",
      "why": "Es cuestión de gusto, y la mitad de los usuarios entra desde el móvil.",
      "steps": ["Añade tres productos", "Baja hasta el final de la lista"],
      "question": "¿Te vale que el total fijo tape parte del último producto?",
      "recommendation": "Dejar margen abajo, porque así se ve siempre entero.",
      "media": [{ "path": "/ruta/absoluta/carrito-movil.png", "label": "Carrito en móvil" }]
    }
  ],
  "tryIt": { "url": "https://app-git-cupon.vercel.app", "command": "pnpm dev" },
  "tasksCreated": [57],
  "followups": [
    { "kind": "performance", "title": "El carrito sigue cargando en menos de 2 s", "check": "LCP de /carrito, medido tres veces. Va mal por encima de 2,5 s", "delayMinutes": 10 }
  ]
}
```

- `task` y `taskType`: quítalos si la PR no tiene issue. `taskType` es `bug`, `feature`, `technical`, `performance`, `research` o `iterative`.
- `localChecks`: todos, también los lentos, con el mismo nombre con el que se lanzaron. `pass`, `fail`, `not-run` si no se pudo ejecutar, `none` si el proyecto no lo tiene, o `deferred` si es uno lento que pasará entero la cola al final. `deferred` solo vale con `--suite-later`, y el script comprueba que esa cola siga viva. Sin CI, un `pass` solo vale si `checks.mjs` lo vio pasar en `headSha`.
- `ui.viewports`: solo los tamaños que `visual-checker` dio por mirados.
- `ui.required` y `ui.sizeRule`: solo si una regla del proyecto quita algún tamaño. `required` son los que pide al menos una pantalla de la PR, y `sizeRule` es la frase del proyecto, copiada tal cual: sale en la PR. Por ejemplo, `"required": ["desktop"], "sizeRule": "El editor, solo en escritorio"`. Sin ellos se exigen los tres.
- `criteria`: todos. `evidence` es `test`, `measure`, `screenshot`, `video`, `command` o `none`. `none` si nadie lo ha comprobado, aunque el código parezca correcto.
- `rounds`: rondas de arreglos. `0` si no hubo ninguna.
- `findings`: todos los de la revisión, con su último estado: `open`, `fixed`, `discarded`, `disputed` si no hubo acuerdo, o `asked` si lo tiene que decidir el usuario: entonces su pregunta va en `points`. `severity` es `critical`, `important` o `minor`. `rounds` es cuántas rondas costó. `foundBy` es cómo se encontró: el nombre de una prueba, `reading`, `ci` o `user`. `proven` es si se demostró. `missedBy`, opcional, es quién debió evitarlo antes de llegar aquí: `task` (la tarea no lo decía), `implement`, `checks` (faltaba un test o una regla) o `nobody`.
- `probes`: las pruebas del revisor, también las que descartó y las que no encontraron nada. `name` es `check`, `criteria`, `edge-test`, `regression`, `mutation`, `browser`, `measure` o `security`. `result` es `ran`, `skipped` o `failed`. Es lo que dirá en el retro qué prueba compensa.
- `points`: los de `judgement.md`, del más al menos importante. `needs` es `look` o `decision`. `reason` es `unrequested`, `unverified`, `impact`, `taste`, `doubt` o `project-rule`.
- `steps`: opcional, si con `where` basta. `why` es obligatorio.
- `tryIt`: opcional. La dirección de la versión de prueba de la PR, si el proyecto la publica, y el comando para levantarla.
- `tasksCreated`: números de las tareas creadas en esta revisión.
- `followups`: opcional. `kind` es `performance`, `errors`, `job` u `other`. Los minutos cuentan desde que el despliegue termina bien.
- `mergePolicy`: `auto`, o `ask` si el proyecto dice que fusiona el usuario.
- `reversible`: `false` si revertir la PR no arregla lo que haga.

Sin claves, datos personales ni rutas de la máquina en los textos: acaban en la PR. Las rutas van solo en `media.path`.
