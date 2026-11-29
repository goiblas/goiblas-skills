# Informe final

Lo que la fase 7 de `SKILL.md` escribe al usuario cuando todas las issues están en un estado final:

```
## Tanda terminada: N issues

| Issue | Resultado | PR | Vueltas |
|-------|-----------|----|---------|
| #12 título | ✅ fusionada (abc1234) | <url> | 2 |
| #15 título | 🟡 PR abierto — <reason> | <url> | 3 |
| #18 título | ❌ bloqueada — <reason> | — | 3 |
| #20 título | ⏸ no iniciada — dependía de #18 | — | 0 |

**Método de fusión:** <MERGE_FLAG> · **Agentes:** modelo <agent_model o "el de la sesión"> · esfuerzo <agent_effort o "por defecto">

### Te toca a ti
- #15: <qué tiene que mirar o decidir, y la URL del PR>
- #18: <qué bloquea>. Los cambios están en <worktree>.
(o "nada")

### Sin aplicar
- #12 [S1] … (o "nada")

### Para probar en <BASE>
Fusionado sin que nadie lo probara a mano:
- [ ] #12 AC2: <criterio sin test, redactado como algo que comprobar>

### Quedan en disco
- <worktree> (rama <rama>) — de #15, PR abierto
(o "nada")
```

- En "Te toca a ti" va también cualquier issue que siga abierta con su PR fusionado, y cualquier worktree o rama que la limpieza no pudo borrar.
- "Para probar" lista primero los criterios sin test de las issues fusionadas. Es lo único que ha entrado en `<BASE>` sin que nada lo comprobara.
- Recuerda que la copia principal no se ha tocado: para tener lo fusionado, `git pull` en `<BASE>`.

Una issue `pr-abierto` se sigue con `/goiblas:review-pr <pr>`. Una `bloqueada` o `no-iniciada`, con `/goiblas:implement <ISSUE>`, que continúa en su rama si existe.
