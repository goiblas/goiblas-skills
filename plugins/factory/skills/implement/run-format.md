# Formato de `run.json`

Cuenta cómo ha ido la implementación. De aquí salen el texto de la PR y los eventos. No inventes valores: si no lo sabes, no lo pongas.

```json
{
  "repo": "acme/app",
  "task": 42,
  "taskType": "feature",
  "title": "Aplicar cupones en el carrito",
  "route": "normal",
  "mode": "persistent",
  "stop": "clean",
  "reason": "",
  "summary": "El carrito aplica el cupón a todos los productos y enseña el descuento.",
  "changes": ["El cálculo del total usa el servicio de ofertas"],
  "rounds": [{ "opened": 2, "fixed": 2, "discarded": 0, "stillOpen": 0 }],
  "criteria": [{ "text": "El cupón se aplica a todos los productos", "evidence": "test", "proof": "cart.test.ts" }],
  "findings": [{ "title": "El total sale en blanco sin conexión", "severity": "important", "category": "edge-case", "status": "fixed" }],
  "checks": [{ "name": "test", "result": "pass", "attempts": 2, "cause": "code" }],
  "decisions": [{ "topic": "rounding", "question": "¿Redondeo por línea o por total?", "choice": "Por línea", "alternative": "Por total", "why": "Es lo que hacen las ofertas", "confidence": "low", "reversible": true, "asked": false }],
  "dependencies": [{ "name": "big.js", "why": "Evita errores de redondeo" }],
  "outsidePlan": ["src/lib/money.ts — hacía falta para compartir el redondeo"],
  "undeclared": [{ "kind": "choice", "topic": "coupon-limit", "text": "Solo se puede usar un cupón por pedido", "where": "src/cart/total.ts:31", "doubtful": true }],
  "unchecked": ["El envío del correo: no hay servidor de pruebas"],
  "criteriaChanged": 0
}
```

Obligatorios: `repo`, `title`, `route`, `mode`, `stop`, `summary` y `criteria`.

- `route`: `quick`, `normal` o `deep`. `mode`: `interactive` o `persistent`.
- `stop`: `clean`, `stuck`, `max-rounds` o `blocked`. Con los tres últimos, `reason` explica por qué en una frase.
- `evidence`: `test`, `measure`, `command`, `visual` o `none`. `visual` es lo que solo se ve en pantalla: lo mira la revisión de la PR.
- `findings`: `severity` y `category` como las da el revisor. `status`: `fixed`, `open` o `discarded`.
- `checks`: `result` es `pass`, `fail` o `none`. `attempts` y `cause`, solo si falló alguna vez. `cause`: `code`, `test`, `types`, `flaky`, `environment` o `already-broken`.
- `decisions`: `asked` es si se lo preguntaste al usuario. Entonces `followedRecommendation` dice si eligió lo que recomendabas.
- `undeclared`: lo que ha encontrado `factory:plan-checker`, tal cual. No lo suavices ni quites nada, salvo que puedas demostrar que es falso.
- `criteriaChanged`: cuántos criterios se han cambiado o añadido desde que empezaste. Dice si la tarea estaba bien escrita.

La PR lleva arriba, en **Dudas**, lo que el script encuentra aquí: decisiones con confianza `low` o que no se pueden deshacer, lo `undeclared` con `doubtful`, criterios sin prueba, fallos `critical` o `important` abiertos, checks en rojo, lo que no se pudo comprobar y el motivo si no acabó en `clean`.
