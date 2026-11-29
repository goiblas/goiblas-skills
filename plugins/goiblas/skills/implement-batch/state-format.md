# Formato del estado en disco

Los dos tipos de archivo que la fase 5 de `SKILL.md` escribe con `Write`.

## `plan-<ISSUE>.json`

El `PLAN` de cada issue. Es el contrato que reciben los dos agentes:

```json
{
  "issue": 123,
  "title": "Descripción corta de la tarea",
  "type": "feat",
  "scope": "theme",
  "branch": "feat/123-dark-mode-toggle",
  "acceptance_criteria": ["AC1: descripción", "AC2: descripción"],
  "context_files": ["ruta/al/archivo.ts — por qué sirve de referencia"],
  "files_to_modify": [
    { "path": "ruta/completa.ts", "reason": "qué cambia y por qué", "pattern_reference": "ruta/a/un/archivo/parecido.ts" }
  ],
  "files_to_create": [
    { "path": "ruta/completa.ts", "reason": "por qué hace falta", "pattern_reference": "ruta/al/archivo/a/imitar.ts" }
  ],
  "files_to_delete": [{ "path": "ruta/completa.ts", "reason": "por qué se borra" }],
  "tests": [{ "path": "ruta/al/test.ts", "covers": "AC1" }],
  "implementation_order": ["1. Primer cambio", "2. Segundo cambio"],
  "constraints_to_watch": ["restricción no obvia de esta tarea"],
  "commits": [{ "message": "feat(theme): add dark mode toggle", "files": ["ruta/completa.ts"] }],
  "checks": { "format": "pnpm exec prettier --write", "lint": "pnpm lint", "typecheck": "pnpm typecheck", "test": "pnpm vitest run", "build": null },
  "browser_check": null
}
```

## `state.json`

El estado de la tanda:

```json
{
  "status": "running",
  "merging": null,
  "repo": "owner/repo",
  "base": "main",
  "merge_flag": "--squash",
  "has_ci": true,
  "delete_branch_on_merge": false,
  "max_parallel": 3,
  "agent_model": null,
  "agent_effort": null,
  "wt_new": null,
  "wt_rm": null,
  "install": "pnpm install --frozen-lockfile",
  "main_status": "",
  "issues": [
    {
      "issue": 123,
      "title": "Descripción corta",
      "state": "pendiente",
      "reason": "",
      "depends_on": [],
      "merge": "auto",
      "branch": "feat/123-dark-mode-toggle",
      "worktree": null,
      "iteration": 0,
      "ci_rounds": 0,
      "pr": null,
      "pr_url": null,
      "head_sha": null,
      "tested_base": null,
      "merge_commit": null,
      "unapplied": []
    }
  ]
}
```
