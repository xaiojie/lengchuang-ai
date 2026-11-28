export const MAX_GOAL_LENGTH: number;
export const MAX_GOAL_CRITERIA: number;
export const MAX_CRITERION_LENGTH: number;
export type ThreadGoal = {revision: number; objective: string; criteria: string[]};
export function parseThreadGoal(value: unknown): ThreadGoal | null;
