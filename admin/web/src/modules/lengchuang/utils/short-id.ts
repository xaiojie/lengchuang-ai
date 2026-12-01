const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function encodeShortUuid(value: string): string {
	const trimmed = String(value || '').trim();
	if (!UUID_RE.test(trimmed)) return trimmed;
	const hex = trimmed.replace(/-/g, '').toLowerCase();
	const bytes = new Uint8Array(16);
	for (let i = 0; i < 16; i++) {
		bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	}
	let out = '';
	for (let i = 0; i < 15; i += 3) {
		const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
		out += B64_ALPHABET[(n >> 18) & 63];
		out += B64_ALPHABET[(n >> 12) & 63];
		out += B64_ALPHABET[(n >> 6) & 63];
		out += B64_ALPHABET[n & 63];
	}
	const last = bytes[15];
	out += B64_ALPHABET[(last >> 2) & 63];
	out += B64_ALPHABET[(last & 3) << 4];
	return out;
}

export function workspaceShortPath(projectId: string): string {
	return `/w/${encodeURIComponent(encodeShortUuid(projectId))}`;
}
