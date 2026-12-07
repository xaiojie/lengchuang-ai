import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const built = await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: root,
    loader: "ts",
    contents: `
      export * from "./lib/platform/captcha";
      export * from "./lib/platform/email-risk";
    `,
  },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
  plugins: [
    {
      name: "mock-db-entry",
      setup(builder) {
        builder.onResolve({ filter: /^@\/db$/ }, () => ({ path: "db", namespace: "auth-test" }));
        builder.onLoad({ filter: /.*/, namespace: "auth-test" }, () => ({
          contents: "export function isDuplicateKey() { return false; } export function getDb() { throw new Error('mock'); }",
          loader: "js",
        }));
      },
    },
  ],
});

const mod = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
const {
  createCaptchaChallenge,
  verifyAndConsumeCaptcha,
  canonicalizeEmail,
  validateRegistrationEmailPolicy,
} = mod;

function createInMemoryAuthLimitDb() {
  const used = new Set();
  return {
    prepare() {
      return {
        bind(key) {
          return {
            async run() {
              if (used.has(key)) return { meta: { changes: 0 } };
              used.add(key);
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

const baseSettings = {
  creditsPerYuan: 100,
  globalBillingMultiplier: "1.5",
  trialFreeMode: false,
  registerBonusCredits: 300,
  minCreditsToStart: 5,
  imageStudioEnabled: true,
  authRequireEmailVerify: true,
  authRequireCaptcha: true,
  authBlockDisposableEmail: true,
  authOnlyMainstreamEmail: false,
  authEmailDomainWhitelist: "",
  authEmailDomainBlacklist: "",
  authIpDailyRegisterLimit: 2,
  authIpBonusLimit: 1,
  mailProvider: "smtp",
  mailFromName: "棱创AI",
  mailFromEmail: "noreply@prism-ai.cn",
  mailSmtpHost: "smtp.qq.com",
  mailSmtpPort: 465,
  mailSmtpSecure: true,
  mailSmtpUser: "noreply@prism-ai.cn",
  mailSmtpPassEncrypted: "",
  mailResendApiKeyEncrypted: "",
};

describe("auth anti-abuse & email policy", () => {
  it("canonicalizes Gmail dots, googlemail, and + aliases", () => {
    const a = canonicalizeEmail("A.B.C+spam1@googlemail.com");
    assert.equal(a.hasPlusAlias, true);
    assert.equal(a.canonicalEmail, "abc@gmail.com");

    const b = canonicalizeEmail("User+2@qq.com");
    assert.equal(b.hasPlusAlias, true);
    assert.equal(b.canonicalEmail, "user@qq.com");
  });

  it("blocks disposable, fake short domains, and + aliases", async () => {
    await assert.rejects(
      () => validateRegistrationEmailPolicy("222@16.com", baseSettings, { checkMx: false }),
      /临时邮箱|一次性邮箱/,
    );
    await assert.rejects(
      () => validateRegistrationEmailPolicy("test@yopmail.com", baseSettings, { checkMx: false }),
      /临时邮箱|一次性邮箱/,
    );
    await assert.rejects(
      () => validateRegistrationEmailPolicy("farmer+1@gmail.com", baseSettings, { checkMx: false }),
      /别名/,
    );
  });

  it("enforces mainstream-only mode while allowing explicit whitelist", async () => {
    const strictSettings = {
      ...baseSettings,
      authOnlyMainstreamEmail: true,
      authEmailDomainWhitelist: "prism-ai.cn, partner.org",
    };
    const okQq = await validateRegistrationEmailPolicy("123456@qq.com", strictSettings, { checkMx: false });
    assert.equal(okQq.canonicalEmail, "123456@qq.com");

    const okCorp = await validateRegistrationEmailPolicy("dev@prism-ai.cn", strictSettings, { checkMx: false });
    assert.equal(okCorp.domain, "prism-ai.cn");

    await assert.rejects(
      () => validateRegistrationEmailPolicy("user@random-domain.xyz", strictSettings, { checkMx: false }),
      /主流邮箱/,
    );
  });

  it("verifies signed SVG captcha once and rejects wrong codes and replays", async () => {
    const challenge = createCaptchaChallenge();
    assert.ok(challenge.token.includes("."));
    assert.ok(challenge.svg.startsWith("<svg"));
    assert.ok(challenge.svg.endsWith("</svg>"));

    // Extract rendered 4 characters from SVG <text> elements
    const chars = [...challenge.svg.matchAll(/<text[^>]*>([A-Z0-9])<\/text>/g)].map((m) => m[1]).join("");
    assert.equal(chars.length, 4);

    const db = createInMemoryAuthLimitDb();
    await assert.rejects(() => verifyAndConsumeCaptcha(db, challenge.token, "ZZZZ"), /不正确/);
    await verifyAndConsumeCaptcha(db, challenge.token, chars.toLowerCase());
    // Replaying the exact same token must be rejected
    await assert.rejects(() => verifyAndConsumeCaptcha(db, challenge.token, chars), /已被使用/);
  });
});
