# Qué merece el tiempo del usuario

No hay lista de zonas prohibidas. Para cada cambio que nota el usuario final, y para cada duda, hazte tres preguntas:

1. **¿Lo pedía la tarea?** Lo que pide la tarea ya está aprobado, dependencias incluidas.
2. **¿Está comprobado de verdad?** Con una prueba, y en los tamaños que pide el proyecto si es interfaz: los tres, si no dice nada.
3. **¿Qué pasa si sale mal?** A cuánta gente afecta, si se nota pronto y si se arregla fácil.

Pedido y comprobado: no hace falta avisar, salvo que un error fuera grave y tu prueba no lo descarte. No pedido o sin comprobar: decide por el daño posible.

**Manda lo que diga el proyecto** en `PROJECT_RULES`. "El proceso de donación no se toca sin avisarme" convierte en punto cualquier cambio ahí. "Las dependencias me dan igual" quita las dudas sobre ellas. Sin reglas, vale el criterio de este archivo.

## Antes de crear un punto

En este orden, y para en el primero que valga:

1. **¿Lo puedo comprobar yo?** Compruébalo.
2. **¿Lo puedo quitar?** Un cambio que nadie pidió y no hace falta se deshace. No se consulta.
3. **¿Hay una opción claramente mejor y fácil de deshacer?** Elígela y cuéntala en el resumen.
4. **¿Le cambiaría algo al usuario saberlo?** Si no, no es un punto.

Las dudas que dejó quien implementó, lo que quedó sin hacer y lo que se hizo sin pedirlo pasan por lo mismo. Muchas ya las resuelve la revisión. Las que no, son puntos.

Si el punto sale de un fallo, ese fallo queda como `asked`. Abierto, la revisión volvería a intentar arreglarlo.

## Qué tipo de punto es

- `look`: tiene que verlo. Aspecto, tacto, textos, o algo que no has podido probar.
- `decision`: tiene que elegir. Todo funciona, pero la respuesta es suya.

## Ejemplos

| Caso | Qué haces |
|------|-----------|
| Instala una dependencia que pedía la issue | Nada |
| Instala una que nadie pidió y se puede evitar | Se quita, como un fallo más |
| Instala una que nadie pidió y hace falta | `decision`, con para qué sirve y qué alternativa hay |
| Cambia un paso de un flujo que ya funcionaba, sin que lo pida la tarea ni haga falta | Se deshace |
| Ese mismo cambio es necesario para cumplir la tarea | `decision`, con antes y después |
| Añade otra forma de hacer algo que ya existía, y la tarea no pedía las dos | Se deja una, si está claro cuál. Si no, `decision`, con captura de las dos |
| La tarea pide algo que deja el flujo más difícil | `decision`, con antes y después y la alternativa más simple |
| Toca un componente compartido y otras pantallas se ven distintas | Míralas. Si cambian a la vista, `look` |
| Responsive bien en los tamaños que tocan | Nada |
| Un tamaño que el proyecto no pide para esa pantalla | Nada: ni se mira ni se pregunta |
| Un tamaño que toca y no se ha podido mirar | `look`, con qué pantalla y a qué ancho |
| Una animación nueva que pedía la tarea | `look` con vídeo, si el resultado es cuestión de gusto |
| Un pago que solo se puede probar de verdad en producción | `look`, con los pasos exactos |
| El revisor y el autor no se ponen de acuerdo | `decision`, con los dos argumentos en una frase cada uno y la prueba que haya |
| La PR dice que la implementación no terminó del todo | `decision`, salvo que hayas comprobado que ya no falta nada |
| Un bug que ya estaba antes de la PR | Nada: va a una tarea |
| Una migración que borra una columna | `reversible` es `false`: pregunta siempre |

## Cómo se escribe un punto

- **Título:** el sitio o lo que cambia. "Resumen del carrito en móvil", no "Revisar CSS".
- **Dónde:** pantalla, ruta y tamaño. Que pueda llegar sin buscar.
- **Por qué:** qué pasaría si nadie lo mira, y por qué no lo has podido resolver tú. Una frase.
- **Pasos:** los justos para llegar y verlo, uno por línea, con los datos de prueba que hagan falta. Que se pueda seguir desde el móvil o sin conocer el código.
- **Pregunta:** una sola, que se conteste con sí, no o una opción. "¿Te vale que el total tape parte del último producto?", no "¿Qué te parece?".
- **Recomendación:** qué harías tú y por qué, en una frase.
- **Prueba visual:** siempre que sea algo que se ve. Captura si está quieto, vídeo si se mueve o son varios pasos.

Ordénalos por el daño que harían si se te pasaran. Más de 5 suele indicar que la tarea era demasiado grande.
