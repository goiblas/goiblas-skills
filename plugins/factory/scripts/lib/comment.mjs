// Writes the PR comment: what the user has to look at or decide, and nothing they do not.

import { deferredChecks, skippedViewports } from "./decision.mjs";

export const MARKER = "<!-- factory-review -->";
const MAX_POINTS = 5;

function renderPoint(point, index, withMedia) {
  const lines = [
    `### ${index + 1}. ${point.title}`,
    "",
    `- **Dónde:** ${point.where}`,
    `- **Por qué te lo pido:** ${point.why}`,
    ...((point.steps ?? []).length > 0 ? ["- **Pasos:**", ...point.steps.map((step, i) => `  ${i + 1}. ${step}`)] : []),
    `- **${point.needs === "look" ? "Mira" : "Decide"}:** ${point.question}`,
    `- **Yo haría:** ${point.recommendation}`,
  ];
  for (const media of point.media ?? []) {
    // Alone in its paragraph, so GitHub embeds a video as a player.
    lines.push("", `**${media.label}**`, "", withMedia ? `![${media.label}](<${media.path}>)` : "_No se ha podido subir._");
  }
  return lines.join("\n");
}

export function renderComment(review, decision, { withMedia = true } = {}) {
  const covered = new Set(review.points.map((point) => point.title));
  const others = decision.blockers.filter((blocker) => !covered.has(blocker.message));
  const proven = review.criteria.filter((criterion) => criterion.evidence !== "none");
  const minor = review.findings.filter((finding) => finding.severity === "minor" && finding.status === "open");
  const total = review.points.length + others.length;

  const out = [MARKER];
  if (decision.outcome === "merge") out.push("## Revisada y fusionada", "", review.summary);
  else {
    const verb = decision.outcome === "human-review" ? "Necesito que mires" : "Necesito que decidas";
    out.push(`## ${verb} ${total} ${total === 1 ? "cosa" : "cosas"}`, "", review.summary);
    const { url, command } = review.tryIt ?? {};
    if (url || command) {
      out.push("", `**Para probarlo:** ${[url, command && `en local, \`${command}\``].filter(Boolean).join(" · ")}`);
    }
    if (review.points.length > MAX_POINTS) {
      out.push("", "> Salen muchos puntos: seguramente la tarea era demasiado grande. Van primero los más importantes.");
    }
    review.points.slice(0, MAX_POINTS).forEach((point, i) => out.push("", renderPoint(point, i, withMedia)));
    if (review.points.length > MAX_POINTS) {
      const rest = review.points.slice(MAX_POINTS).map((point, i) => renderPoint(point, i + MAX_POINTS, withMedia));
      out.push("", "<details><summary>El resto</summary>", "", rest.join("\n\n"), "", "</details>");
    }
    if (others.length > 0) out.push("", "### También impide fusionar", "", ...others.map((item) => `- ${item.message}`));
  }

  if (proven.length > 0) {
    out.push("", decision.outcome === "merge" ? "### Comprobado" : "### Ya comprobado, no hace falta que lo mires", "");
    out.push(...proven.map((criterion) => `- ${criterion.text} — ${criterion.proof}`));
  }
  const skipped = skippedViewports(review);
  if (skipped.length > 0) out.push("", `Sin mirar en ${skipped.join(" ni ")}, por la regla del proyecto: «${review.ui.sizeRule}»`);
  const deferred = deferredChecks(review);
  if (deferred.length > 0) out.push("", `Aquí solo se han pasado los tests afectados de ${deferred.join(" y ")}. Enteros van al final de la cola.`);
  const simplified = review.findings.filter((finding) => finding.category === "simplify" && finding.status === "fixed");
  const fixed = review.findings.filter((finding) => finding.category !== "simplify" && finding.status === "fixed");
  const section = (title, lines) => lines.length > 0 && out.push("", `### ${title}`, "", ...lines.map((line) => `- ${line}`));
  section("Encontrado y arreglado", fixed.map((finding) => finding.title));
  section("Simplificado", simplified.map((finding) => finding.title));
  section("Bugs anteriores, en su propia tarea", (review.tasksCreated ?? []).map((number) => `#${number}`));
  section(
    "Para revisar después del despliegue",
    (review.followups ?? []).map((item) => `${item.title}, a los ${item.delayMinutes} minutos: ${item.check}`),
  );
  if (minor.length > 0) out.push("", "### Detalles menores sin aplicar", "", ...minor.map((finding) => `- ${finding.title}`));
  if (decision.outcome !== "merge") {
    out.push("", "---", "Si te encaja, fusiónala o responde «fusiona». Si no, responde con el número y qué cambiarías.");
  }
  return `${out.join("\n")}\n`;
}

/** Files the comment references, once each. */
export function mediaPaths(review) {
  return [...new Set(review.points.flatMap((point) => (point.media ?? []).map((media) => media.path)))];
}
