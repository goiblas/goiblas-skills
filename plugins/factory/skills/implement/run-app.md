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

4. **Párala cuando termine de probar:** al decir que ya está, al pedir la PR o que se fusione, o al cerrar. Si pide cambios, sigue en marcha mientras los haces. Para solo lo que has arrancado tú, por su PID, con los servicios que hayas levantado para ella. El enlace se quita solo.
