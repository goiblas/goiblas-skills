# Cuerpo del PR

Lo que el paso 6.6 de `SKILL.md` escribe en `<STATE>.pr-<ISSUE>.md`.

Si el repo tiene plantilla de PR (`.github/pull_request_template.md`), sigue su estructura. Si no:

```
## Resumen
- qué hace el PR y por qué (de 2 a 4 puntos)

## Cambios
- agrupados por área, con los archivos clave

## Cómo se ha comprobado
- [x] lint, typecheck y tests (N) pasan en local
- [x] revisión automática sin problemas críticos ni warnings, en N vueltas
- [x] AC1: <criterio> — con test
- [ ] AC2: <criterio> — sin test, hay que comprobarlo a mano

## Sin aplicar
- [S1] <sugerencia del revisor que no se ha aplicado>

Closes #<ISSUE>
```

- En un `fix`, añade `## Causa` antes de `## Cambios`: qué provocaba el bug y por qué.
- Quita `## Sin aplicar` si `unapplied` está vacío.
- Si `merge` es `manual`, la primera línea del cuerpo es: `> Fusión manual: <motivo>`.
