export const MAX_GOAL_LENGTH = 8000;
export const MAX_GOAL_CRITERIA = 12;
export const MAX_CRITERION_LENGTH = 240;

// The platform and the generator accept exactly the same immutable goal shape.
export function parseThreadGoal(value) {
  if (!value || !Number.isSafeInteger(value.revision) || value.revision < 0 || value.revision > 0xffffffff ||
      typeof value.objective !== "string" || !value.objective.trim() || value.objective.length > MAX_GOAL_LENGTH ||
      !Array.isArray(value.criteria) || value.criteria.length > MAX_GOAL_CRITERIA ||
      !value.criteria.every(item => typeof item === "string" && item.trim() && item.length <= MAX_CRITERION_LENGTH && !/[\r\n]/.test(item))) return null;
  return {revision: value.revision, objective: value.objective, criteria: value.criteria.map(item => item.trim())};
}
