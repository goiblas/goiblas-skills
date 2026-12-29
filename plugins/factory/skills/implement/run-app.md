# Levantar la app para el usuario

Cuando dice "levántala" para probar el cambio.

1. **Arráncala desde `WORKDIR`**, en segundo plano, como digan las reglas del proyecto y en un puerto libre. No le des la de un servidor que ya estuviera en marcha: puede ser otra rama.
2. **Comprueba que responde.** Si no arranca, di por qué y con qué comando se levanta, y no pongas dirección.
3. **Pon la dirección en el panel** y dásela en el chat, ya en la pantalla del cambio:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/panel.mjs" set --session "${CLAUDE_SESSION_ID}" <<'EOF'
{ "local": "http://localhost:<puerto>/<pantalla del cambio>" }
EOF
```

Donde ponga la carpeta del plugin y la sesión, son las de la skill que te ha traído aquí.

4. **Párala cuando termine de probar:** al decir que ya está, al pedir la PR o que se fusione, o al cerrar. Si pide cambios, sigue en marcha mientras los haces, y se para al volver a esperarle.

Si ya se levantó antes para esta tarea, vuelve a hacerlo con el mismo comando y el mismo `.env`: su base de datos sigue ahí. No la prepares de cero.

## Pararla

También cuando la tarea se queda esperando al usuario, con lo que levantaran los agentes.

1. **Con el comando del proyecto, si lo tiene**, en cada carpeta de la tarea en la que se levantó: la suya y la copia del revisor. Es el único que para sus contenedores. Antes de lanzarlo, comprueba qué hace:
   - Tiene que **conservar los datos**. `docker compose stop` sirve. `down -v` o uno que borre la base de datos, no: esos son para después de fusionar.
   - Tiene que parar **solo lo de esa carpeta**. Una base de datos o un Redis que comparten varias tareas se quedan en marcha.
   - Si no lo sabes, no lo lances y di qué queda levantado.
2. **Lo demás:**

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/apps.mjs" stop --session "${CLAUDE_SESSION_ID}"
```

Para los procesos que ha arrancado esta sesión en las carpetas del proyecto. No toca los del usuario ni los de otra tarea. Lo que diga que sigue en marcha, díselo al usuario: no lo fuerces. El enlace del panel se quita solo.
