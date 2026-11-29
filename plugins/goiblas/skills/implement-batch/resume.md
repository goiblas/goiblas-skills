# Reanudar

Vienes de la fase 1 de `SKILL.md` con un `state.json` a medias. No planifiques: los planes están en los `plan-<ISSUE>.json`. Recupera `MAIN_STATUS` con `git status --porcelain` y comprueba cada issue que no esté en un estado final contra lo que hay de verdad. Los agentes de la sesión anterior ya no existen.

- **Tiene `pr`** → `gh pr view <pr> --json state,headRefOid`. `MERGED` → 6.8, paso 4. `OPEN` → 6.7. `CLOSED` → `pr-abierto`, "alguien cerró el PR".
- **No tiene `pr` y su worktree existe con cambios o commits propios** (`git -C "<worktree>" status --short` y `git -C "<worktree>" log --oneline origin/<BASE>..HEAD`) → 6.4: lo que haya en disco se revisa, y lo que falte volverá al executor como problema.
- **Su worktree existe y está intacto** → 6.2, sin sumar `iteration`.
- **No tiene worktree** → `pendiente`.

Después sigue con las pasadas normales de la fase 6.
