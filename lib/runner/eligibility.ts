// Old pending requests remain visible after a migration without spending new provider credit.
export function queueStart() {
  return process.env.LC_QUEUE_SINCE || "0000-01-01T00:00:00.000Z";
}
