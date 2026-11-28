export default function handle(request, state) {
  if (request.path === "/api/health") return { status: 200, body: { ready: true } };
  if (request.path !== "/api/customers") return { status: 404, body: null };
  const customers = state.customers ?? [];
  if (request.method === "GET") return { status: 200, body: { customers } };
  const input = request.body;
  const invalid = { status: 400, body: { error: "请核对输入" } };
  if (request.method !== "POST" || !input || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return invalid;
  if (input.action === "register") {
    const name = typeof input.name === "string" && input.name.trim();
    if (!name || name.length > 80) return invalid;
    customers.push({ id: String(customers.length + 1), name, date: input.date, notes: [], deals: [] });
  } else {
    const customer = customers.find(row => row.id === input.id);
    if (!customer) return invalid;
    if (input.action === "follow") {
      if (typeof input.note !== "string" || !input.note.trim() || input.note.length > 160) return invalid;
      customer.notes.push({ text: input.note.trim(), date: input.date });
    } else if (input.action === "deal") {
      const cents = Math.round(input.amount * 100);
      if (typeof input.amount !== "number" || !Number.isSafeInteger(cents) || cents <= 0) return invalid;
      customer.deals.push({ cents, date: input.date });
    } else return invalid;
  }
  return { status: 201, body: { customers }, state: { customers } };
}
