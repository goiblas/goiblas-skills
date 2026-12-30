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
  "undeclared": [{ "kind": "choice", "topic": "coupon-limit", "text": "Solo se puede usar un cupón por pedido", "where": "src/cart/total.ts:31" }],
  "tests": ["cart.test.ts: un caso más, dos productos iguales. Protege el total que se cobra"],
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
- `outsidePlan`: archivos tocados que no estaban en el plan. Solo se cuentan para el retro: en la PR ya se ven en el diff.
- `undeclared`: lo que ha encontrado `factory:plan-checker` y sigue siendo verdad. `kind` es `missing` (se pidió y no está hecho), `extra` (está hecho y nadie lo pidió) o `choice` (elegido sin preguntar). No lo suavices. Quita solo lo que ya hayas resuelto o puedas demostrar que es falso.
- `tests`: qué tests nuevos o cambiados quedan y qué protegen. Si no queda ninguno, una línea con el motivo: "Ninguno nuevo: ya lo cubre `cart.test.ts`". Sale en la PR, en **Comprobado**.
- `unchecked`: lo que nadie ha podido comprobar y qué pasaría si falla. Lo `visual` no va aquí: lo mira la revisión.
- `criteriaChanged`: cuántos criterios se han cambiado o añadido desde que empezaste. Dice si la tarea estaba bien escrita.

La PR lleva arriba, en **Dudas**, lo que el script encuentra aquí: decisiones con confianza `low` o que no se pueden deshacer, las `choice` de `undeclared`, criterios sin prueba, fallos `critical` o `important` abiertos, checks en rojo, lo que no se pudo comprobar y el motivo si no acabó en `clean`. Los `missing` van antes, en **Pedido y sin hacer**, y los `extra` después de los cambios, en **Hecho sin pedirlo**. Lo que está vacío no sale.
