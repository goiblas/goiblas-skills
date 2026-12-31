# Qué cambia según el tipo

Sin etiqueta de tipo, dedúcelo de la tarea y dilo.

## Bug (`type:bug`)

Reproduce el fallo **antes** de tocar nada, con un test, un script o la app, y que falle por el motivo correcto. Al terminar, repite lo mismo. El test se queda si el fallo puede volver y ningún otro lo detectaría. Si no consigues reproducirlo, no arregles a ciegas: di qué has probado y qué dato falta. En persistente, esa es la duda que va arriba.

**Busca qué PR lo trajo**, con `git log -S` o `git blame` sobre la línea culpable y `gh pr list --state merged --search "<sha>"`. Si la encuentras, regístralo al terminar:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/implement.mjs" escaped --session "${CLAUDE_SESSION_ID}" --repo <REPO> --task <ISSUE> --pr <PR culpable> --data '{"severity":"important","category":"edge-case","missedBy":"review","probe":"edge-test"}'
```

`missedBy` es quién debió verlo: `task` (no estaba en la tarea), `implement`, `checks` (faltaba un test o una regla), `review` o `nobody` (solo se podía ver en producción). `probe` es la prueba que lo habría encontrado, con los nombres de la revisión: `edge-test`, `regression`, `mutation`, `browser`, `measure`, `security`. Sin una PR clara, no registres nada: un dato inventado estropea el retro.

Arregla la causa. Busca si el mismo error está en otros sitios: arréglalo si es la misma causa y dilo si no.

## Mejora (`type:feature`)

Cada criterio se comprueba usando la app, no solo con tests de funciones. Cubre vacío, error, cargando y móvil aunque la tarea no los nombre. Móvil no, si `## Revisión` dice que esa parte no se mira ahí.

## Técnica (`type:technical`)

El usuario final no debe notar nada. Antes de empezar, mira qué tests cubren lo que vas a mover. Si no bastan, comprueba que se comporta igual: guarda lo que devuelve el código viejo con entradas variadas y compáralo con el nuevo. Puede ser un script temporal. Si esa parte importa o se rompe con facilidad, escribe un test que se quede, en su propio commit y antes del cambio, y comprueba que pasa con el código viejo.

## Rendimiento (`type:performance`)

Mide antes, con el mismo comando que usarás después, y apunta el número. Haz un cambio cada vez y mide. Lo que no mejora la medida se deshace. La prueba del criterio es la tabla de antes y después, con varias medidas y no una sola.

## Investigación (`type:research`)

No hay rama, camino ni PR. El resultado es una respuesta y las tareas que salen de ella.

1. Contesta la pregunta con pruebas. Di en una línea cómo la vas a buscar, según dónde esté la respuesta:

   | La respuesta está | Cómo |
   |-------------------|------|
   | En el código o en los datos | Tú: léelo, mídelo o haz un prototipo que no se commitea |
   | En una o dos páginas oficiales | Tú, con WebSearch y WebFetch |
   | Fuera, y hay que comparar o contrastar fuentes: proveedores, librerías, precios, normativa | El workflow `deep-research` de Claude Code, una sola vez |
   | En los dos sitios | Primero lo de fuera. Después, un prototipo o una medida con la opción que gane |

   A `deep-research` pásale la pregunta con lo que ya está decidido y lo que descarta una opción: "para Next.js, con pagos en euros". Sin nombres de clientes, datos ni código privado: acaba en búsquedas web. Su informe no es la decisión: comprueba en su fuente los datos que la cambiarían, y que encajan con este proyecto. Si no se puede lanzar, busca tú en varias fuentes y dilo.
2. Escribe la decisión, con enlaces a las fuentes, qué opciones había, por qué esta y qué queda sin saber.
3. Propón las tareas que salen, cada una con tipo, título y criterios, o el motivo para no hacer nada.
4. Guárdalo todo en `RUN_DIR/research.md` y registra que has terminado:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/event.mjs" record implement.finished --session "${CLAUDE_SESSION_ID}" --data '{"taskType":"research","stop":"clean"}'
```

`stop` es `blocked` si no has podido contestar.

5. **Enseña la respuesta y la lista antes de crear nada**, y termina el turno. Di que con su sí creas las tareas, dejas la decisión en un comentario de la issue y la cierras.
6. Con su sí, haz esas tres cosas y ninguna más. Cada tarea, con la plantilla de su tipo (`cat "${CLAUDE_PLUGIN_ROOT}/skills/create-task/types.md"`) y la etiqueta que use el proyecto:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/create-task.mjs" --session "${CLAUDE_SESSION_ID}" --repo <REPO> --type feature --title '<título>' --label 'type:feature' <<'EOF'
<cuerpo>
EOF
```

En persistente es igual hasta el paso 5: la sesión se queda esperándole. No crees ni comentes nada sin su sí.

## Iterativa (`type:iterative`)

Se sabe qué parte mejorar, pero no cómo. Se acepta cuando el usuario dice que está bien, así que el plan no se cierra al principio.

1. Enseña pronto algo que se pueda ver: la app levantada o una captura.
2. Pide una reacción concreta: "¿más aire entre tarjetas o más tarjetas a la vista?".
3. Cambia, enseña y repite. Checks en cada vuelta. La revisión, una vez al final.
4. Apunta qué ha descartado y por qué, para no volver a proponerlo.

En persistente no hay nadie que reaccione: haz la mejor propuesta que puedas, una sola, y abre la PR. La revisión pondrá las capturas y se la dejará al usuario: una Iterativa nunca se fusiona sola.
