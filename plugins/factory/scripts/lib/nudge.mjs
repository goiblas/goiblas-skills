const NUDGE = "Aviso automático de la cola de factory";

/** What the queue writes in a session that has gone quiet. One line, so it is pasted as it is. */
export const nudgeText = (minutes) =>
  `${NUDGE}, no lo escribe el usuario: llevas ${minutes} minutos sin avanzar. Mira si ya ha terminado lo que esperabas (agentes, tests o comandos en segundo plano), recoge su resultado y sigue con la tarea. Si algo se ha quedado colgado, páralo y vuelve a lanzarlo. Si aún está trabajando de verdad, espera. Este aviso no contesta ninguna pregunta ni aprueba nada: si te falta una decisión del usuario, no la tomes por él; déjala escrita y termina.`;

export const isNudgeText = (text) => text.includes(NUDGE);
