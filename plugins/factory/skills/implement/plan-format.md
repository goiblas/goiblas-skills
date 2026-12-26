# Formato del plan y entrada de los workflows

`PLAN`, lo que reciben `factory:builder` y `factory:build`:

```json
{
  "summary": "Añade el cupón al carrito",
  "approach": "El descuento se calcula en el servidor, con el mismo servicio que las ofertas",
  "criteria": [{ "id": "AC1", "text": "El cupón se aplica a todos los productos", "proof": "test en cart.test.ts" }],
  "files": [{ "path": "src/cart/total.ts", "action": "modify", "why": "Suma el descuento", "pattern": "src/cart/offers.ts" }],
  "phases": [{ "title": "Cálculo", "goal": "El total aplica el cupón", "files": ["src/cart/total.ts"], "done": "pnpm vitest run src/cart" }],
  "decisions": [{ "topic": "rounding", "question": "¿Redondeo por línea o por total?", "choice": "Por línea", "alternative": "Por total", "why": "Es lo que hacen las ofertas", "confidence": "high", "reversible": true }],
  "risks": ["El cupón caducado ya se valida en otro sitio"]
}
```

- `action`: `create`, `modify` o `delete`. Comprueba que existen los archivos que no se crean.
- `phases`: al menos una. Van en orden, no en paralelo: trabajan sobre la misma carpeta. Sepáralas solo si una sola persona no tendría todo en la cabeza.
- `confidence`: `high`, `medium` o `low`. `topic`: una etiqueta corta en inglés, sin datos de la tarea.

## Entrada de `factory:build`

```json
{
  "workdir": "/ruta/absoluta",
  "baseSha": "abc123",
  "task": "Tipo, contexto y criterios de la tarea, tal cual",
  "plan": {},
  "checks": { "format": null, "lint": "pnpm lint", "typecheck": "pnpm typecheck", "test": "pnpm vitest run", "build": null },
  "projectRules": "Las secciones Implementación y Revisión del proyecto",
  "persistent": false,
  "maxRounds": 5,
  "screens": ["/cart"],
  "mediaDir": "/Users/yo/.goiblas-factory/runs/acme-app-42",
  "model": null,
  "effort": null
}
```

- Pásala como objeto, no como texto.
- `screens`: las pantallas que cambian. Vacío si la tarea no toca la interfaz.

Devuelve `stop`, `reason`, `rounds`, `findings`, `criteria`, `checks`, `decisions`, `dependencies`, `outsidePlan`, `media` y `unchecked` (lo que nadie pudo comprobar). Son los mismos nombres que usa `run.json`.
