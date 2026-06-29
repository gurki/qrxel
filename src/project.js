export function invertProjectPolarity(project, { baseInk = "#17172f", basePaper = "#fff8e8" } = {}) {
  project.sourceInverted = !project.sourceInverted;
  project.backgroundColor = project.sourceInverted ? baseInk : basePaper;
  project.baseLayer = project.matrix.map((row) => row.map(Boolean));
  project.baseColor = project.sourceInverted ? basePaper : baseInk;
  project.savedAt = new Date().toISOString();
  return project;
}
