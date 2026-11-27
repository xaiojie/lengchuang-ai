const bytes = new TextEncoder();

async function signingKey(secret: string) {
  return crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign", "verify",
  ]);
}

export async function projectToken(secret: string, id: string) {
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), bytes.encode("lingchuang-harness:" + id));
  return Array.from(new Uint8Array(signature), (value) => value.toString(16).padStart(2, "0")).join("");
}

export async function allowsInference(secret: string, id: string, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const key = await signingKey(await projectToken(secret, id));
  const signature = Uint8Array.from(token.match(/../g)!, (value) => parseInt(value, 16));
  return crypto.subtle.verify("HMAC", key, signature, bytes.encode("lingchuang-inference/v1"));
}
