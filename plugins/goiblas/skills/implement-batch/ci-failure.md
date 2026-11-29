# Cuando falla un check del CI

Viene del paso 6.7 de `SKILL.md`: el comando de espera ha terminado y algún check del PR está en rojo. Diagnostica:

```bash
gh pr checks <pr> --json name,bucket,link,workflow
gh run view <run-id> --log-failed
gh run list --branch <BASE> --limit 5 --json conclusion,workflowName,headSha
```

El `run-id` sale del `link` del check que falla (`…/actions/runs/<run-id>/job/…`). Del log, quédate con el error y unas líneas de contexto: no lo copies entero. Clasifica y cita la línea del log que lo demuestra:

- **Lo causa este PR** (falla código o un test que el PR toca, o algo que depende de lo que cambia) → si `ci_rounds` ya es 2, `pr-abierto` con `reason` "CI en rojo tras 2 arreglos". Si no, `ci_rounds += 1` y es un arreglo: redacta el fallo como un problema `[CRITICAL-CI-1]` con su archivo, el error y qué job lo da, ponlo en `REVIEWER_FEEDBACK` y vuelve a 6.2. El arreglo pasa por el reviewer como cualquier otro cambio. Al llegar a 6.5 el commit es un `fix(...)` nuevo, y en 6.6 solo haces el push y guardas el `head_sha` nuevo: el PR ya existe.
- **Ya falla en `<BASE>`** (el mismo workflow está en rojo ahí) → `pr-abierto`, `reason` "el CI de <BASE> está roto: <workflow>". No lo arregles.
- **Fallo pasajero** (tiempo agotado, red, infraestructura, sin relación con el cambio) → `gh run rerun <run-id> --failed`, una sola vez por PR, y relanza el comando de espera. Si vuelve a fallar igual, `pr-abierto`.
- **No lo puedes diagnosticar** (un check externo sin log, o no está claro) → `pr-abierto`, con lo que sepas en `reason`.

Antes de relanzar el executor para un arreglo de CI, pon el worktree al día por si la rama se actualizó en GitHub:

```bash
git -C "<worktree>" pull --ff-only origin <rama>
```
