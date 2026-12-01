import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({
  absWorkingDir: root,
  stdin: { resolveDir: root, loader: "ts", contents: 'export * from "./lib/short-id";' },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
});

const { encodeShortUuid, decodeShortUuid } = await import(
  "data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64")
);

test("encodeShortUuid and decodeShortUuid are lossless and URL-safe", () => {
  const samples = [
    "e9077fd4-f1ca-4636-acf8-31010cd46662",
    "00000000-0000-4000-8000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "A1B2C3D4-E5F6-4789-ABCD-0123456789EF",
  ];
  for (const uuid of samples) {
    const short = encodeShortUuid(uuid);
    assert.equal(short.length, 22);
    assert.match(short, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(decodeShortUuid(short), uuid.toLowerCase());
  }
});

test("decodeShortUuid preserves legacy UUIDs and rejects invalid trailing bits", () => {
  const legacy = "e9077fd4-f1ca-4636-acf8-31010cd46662";
  assert.equal(decodeShortUuid(legacy), legacy);
  assert.equal(decodeShortUuid("custom-id"), "custom-id");
  assert.equal(encodeShortUuid("custom-id"), "custom-id");
  // Non-zero trailing 4 bits in the 22nd char must not be decoded into an ambiguous UUID
  assert.equal(decodeShortUuid("AAAAAAAAAAAAAAAAAAAAAB"), "AAAAAAAAAAAAAAAAAAAAAB");
});
