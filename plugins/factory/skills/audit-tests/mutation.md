# Mutaciones

Romper el código a propósito y ver qué tests se enteran. Es la única prueba de que un test sirve: la cobertura solo dice que pasó por ahí.

**Siempre en `COPY`, nunca en la carpeta del usuario.** Y siempre en poco código: las reglas de negocio de la zona, no el proyecto entero.

## Qué método

| Los tests que protegen esa zona | Método |
|---------------------------------|--------|
| Unitarios o de componentes en Vitest o Jest, que corren en Node | Stryker |
| Navegador, incluido el modo navegador de Vitest | A mano |
| Integración con base de datos o servicios | A mano: Stryker lanza varios a la vez sobre los mismos datos |
| Otro lenguaje u otro runner | La herramienta que ya use el proyecto, o a mano |

## Stryker

Si el proyecto ya lo tiene, usa el suyo. Si no, instálalo solo en `COPY`, con el gestor del proyecto y en el paquete que toque: `@stryker-mutator/core` y `@stryker-mutator/vitest-runner` o `@stryker-mutator/jest-runner`, los dos con la misma versión. Si no admite el Node o el runner del proyecto, no cambies nada del proyecto para que entre: a mano.

Escribe `stryker.audit.json` en ese paquete:

```json
{
  "testRunner": "vitest",
  "plugins": ["@stryker-mutator/vitest-runner"],
  "mutate": ["src/billing/total.ts"],
  "disableBail": true,
  "reporters": ["json"],
  "jsonReporter": { "fileName": "<TESTS_DIR>/<fecha>/mutation.json" }
}
```

- `disableBail` es obligatorio. Sin él se para en el primer test que falla, y los demás que también se enteran parecen inútiles.
- `mutate` admite un trozo: `src/billing/total.ts:10-60`.
- Si los tests llegan al código sin importarlo, por ejemplo llamando a la API, añade `"vitest": { "related": false }`.
- Si el proyecto tiene la integración en el mismo runner, dale una configuración que solo lleve los unitarios, con `vitest.configFile` o `jest.configFile`.

```bash
npx stryker run stryker.audit.json
node "${CLAUDE_PLUGIN_ROOT}/scripts/mutation-report.mjs" read <TESTS_DIR>/<fecha>/mutation.json
```

Empieza por **un solo archivo** y mira cuánto tarda. Con ese dato calcula el resto: si pasa de 10 minutos, recorta la zona o pregunta.

Cómo leerlo:

- **`detectNothing`**: pasa por el código y nunca se entera de que está roto. Suele faltarle una comprobación, o mirar solo su mock.
- **`coveredByOthers`**: todo lo que detecta lo detecta también otro. Es candidato, no sentencia. Dos tests iguales salen los dos aquí y solo se puede ir uno.
- **`needed`**: con `onlyIt`, las roturas que solo detecta él. Se queda, o lo suyo pasa a otro antes de quitarlo.
- **`unprotected`**: roturas que no ve nadie. Con `reached: false`, ningún test pasa por ahí.
- **`unrelated`**: tests que no pasan por este código. No dice nada de ellos.

**Antes de proponer quitar varios, pregúntalo junto**, no de uno en uno:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/mutation-report.mjs" read <mutation.json> --without 'src/total.test.ts > suma líneas' --without 'src/old.test.ts'
```

`lost` es lo que dejaría de detectarse. `unsure`, lo que no se sabe: trátalo como perdido.

**Solo vale para el código que has mutado.** Si el test protege además otra zona, muta también esa antes de darlo por repetido.

## A mano

De 3 a 6 roturas por comportamiento, creíbles: las que haría alguien con prisa. Invertir una condición, mover un límite, quitar una comprobación de permiso, olvidar un filtro, devolver el dato de otro. En permisos y datos de cada cuenta, quita el filtro de la consulta: con una base de datos simulada que lo ignora, todo sigue en verde.

1. Rompe una sola cosa.
2. Lanza el candidato y los que se quedarían, por separado, y apunta cuál falla.
3. Comprueba que falla por la rotura y no por otra cosa.
4. Deja el código como estaba (`git diff` vacío en ese archivo) antes de la siguiente.

Guarda la lista en `<TESTS_DIR>/<fecha>/breaks.md`: archivo, qué se cambia y qué tests la detectan. Es lo que se repite al comprobar los cambios.

## Qué hacer con lo que no ve nadie

No persigas un porcentaje. Muchas roturas que sobreviven dan igual: un texto, un registro, un cambio que no altera el resultado. Traduce cada una a palabras del producto ("se podría devolver una factura de otro") y quédate solo con las que importarían si pasaran de verdad.
