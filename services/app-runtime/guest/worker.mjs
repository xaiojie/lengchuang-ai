import { readFileSync, writeFileSync } from 'node:fs';

const { request, state } = JSON.parse(readFileSync('/app-input.json', 'utf8'));
const { default: handle } = await import('/app/server.mjs');
const result = await handle(request, state);
writeFileSync(Number(process.env.LC_RESULT_FD), JSON.stringify(result));
