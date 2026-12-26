// Writes the PR comment: what the user has to look at or decide, and nothing they do not.

export const MARKER = "<!-- factory-review -->";
const MAX_POINTS = 5;

function renderPoint(point, index, withMedia) {
  const lines = [
    `### ${index + 1}. ${point.title}`,
    "",
    `- **Dónde:** ${point.where}`,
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
