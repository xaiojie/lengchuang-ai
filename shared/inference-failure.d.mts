export type UpstreamInferenceCode = "upstream_context" | "upstream_credentials" | "upstream_credit" | "upstream_rate_limit"
  | "upstream_unavailable" | "upstream_network" | "upstream_response";

export function embeddedInferenceCode(data: unknown): UpstreamInferenceCode | undefined;

export const unattributedTurnFailure: string;
export const upstreamFailures: Readonly<Record<UpstreamInferenceCode, {cause:string; text:string}>>;
