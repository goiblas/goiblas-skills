# Cerrar

La PR está fusionada o cerrada. Queda dejar el ordenador como si no hubiera pasado nada.

**Antes**, para la app y los procesos que hayas arrancado tú en esta sesión.

## 1. Limpiar

Desde la carpeta de la sesión:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/close.mjs" clean --repo <REPO> --pr <PR>
```

Actualiza la rama base en local, borra la copia del revisor y las carpetas de la PR, y borra la rama local si está fusionada. Lo que tenga cambios sin commitear o commits sin subir no lo toca, y lo dice en `problems`. No lo arregles a la fuerza: cuéntalo.

Devuelve `base`, la carpeta con la rama base al día.

## 2. Ponerse al día

En `base`, los comandos de `## Al fusionar` del proyecto. Sin esa sección, instala dependencias solo si ha cambiado el lockfile.

Las migraciones, **solo contra la base de datos local**. Comprueba a dónde apunta la conexión antes de lanzarlas, sin enseñar sus claves. Si no es local, o no lo sabes, no las lances y dilo.

## 3. Lo que queda para después

Solo si la PR se ha fusionado y `review.json` tiene `followups`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/followup.mjs" add --file "<REVIEW_DIR>/review.json" --cwd "<base>" --deploy '{"kind":"github"}'
```

Las apunta en el temporizador del Mac, que abre una sesión nueva cuando toca. `--cwd` es una carpeta que siga existiendo después de limpiar, nunca la de la PR. `--deploy` sale de la sección `## Despliegue` del proyecto:

| El proyecto dice | `--deploy` |
|------------------|------------|
| Nada, o Vercel, Railway o GitHub Actions con `environment` | `{"kind":"github"}` |
| El nombre del entorno | `{"kind":"github","environment":"<nombre exacto>"}` |
| Un comando que acaba bien cuando ya está desplegado | `{"kind":"command","command":"<comando>"}`. Recibe el commit en `FACTORY_SHA` |
| Que no se despliega | `{"kind":"merge"}`: el tiempo cuenta desde que se fusiona |

Si sale con código 2, el temporizador no está instalado. No lo instales: di que las revisiones quedan solo en la PR y que se activa con `/factory:followup install`.

## 4. Despedirse

```
## PR #<N>: fusionada | cerrada

<una frase con qué cambia>
<url>

**Fallos arreglados:** <n> · **Simplificado:** <qué, o "nada">
**Tareas creadas:** <enlaces, o "ninguna">
**Para después:** <revisiones futuras, o "nada">
**Local:** <al día | qué ha quedado sin limpiar y por qué>
```

## 5. Cerrar la sesión

Solo si `problems` está vacío, el paso 2 ha ido bien y no hay nada que el usuario tenga que contestar. Es siempre lo último que haces:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/close.mjs" session --session "${CLAUDE_SESSION_ID}" --repo <REPO> --pr <PR>
```

Dentro de Herdr, cierra el panel unos segundos después, y con él esta sesión de Claude. Fuera de Herdr no hace nada. Se puede volver a abrir con `claude --resume`.

No escribas nada más después.
