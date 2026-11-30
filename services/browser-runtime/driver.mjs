import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { MAX_BROWSER_DIAGNOSTIC, parseBrowserScenario } from "../../shared/browser-check.mjs";

// This origin never has a listening HTTP server. Only the three routes below can respond.
const rootURL = "http://127.0.0.1:19421/";
const moduleURL = rootURL + "lc-app-frame-v1.js";
const backendURL = rootURL + "api/apps/browser-check/backend?version=candidate";
const dimensions = { desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } };
const actionRoles = ["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "radio", "switch", "treeitem"];
const uiTimeout = 3500;
const runTimeout = 95_000;
const isAppDocument = url => url === "about:srcdoc" || url.startsWith("about:srcdoc#");

function cleanDiagnostic(text, max = MAX_BROWSER_DIAGNOSTIC) {
  if (typeof text !== "string") return "";
  const cleaned = text.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  return (cleaned.length > max ? cleaned.slice(0, max - 1) + "…" : cleaned).toWellFormed();
}

class CheckFailure extends Error {
  constructor(reason, code = "browser", diagnostic = "") {
    super(reason);
    this.reason = reason;
    this.code = code;
    this.diagnostic = cleanDiagnostic(diagnostic);
  }
}

// The published frame's own policy still applies. Additionally block workers, including blob workers.
function documentPolicy(backend) {
  return [
    "default-src 'none'", "script-src 'unsafe-inline' blob:" + (backend ? " " + moduleURL : ""),
    "style-src 'unsafe-inline'", "img-src data: blob:", "font-src data:", "media-src data: blob:",
    "frame-src 'self' about:", "connect-src " + (backend ? "'self'" : "'none'"), "base-uri 'none'",
    "form-action 'none'", "frame-ancestors 'none'", "worker-src 'none'",
  ].join("; ");
}

async function poll(probe, reason, state) {
  let deadline = Date.now() + uiTimeout;
  for (;;) {
    if (state.error) throw state.error;
    const match = await probe();
    if (match) return match;
    // Only the verifier's actual transport earns extra time. Page timers cannot extend the check.
    if (state.pending) deadline = Date.now() + uiTimeout;
    if (Date.now() >= deadline) throw new CheckFailure(reason);
    await delay(65);
  }
}

async function oneVisible(locators, state) {
  return poll(async () => {
    for (const locator of locators) {
      const visible = locator.filter({ visible: true });
      const count = await visible.count();
      if (count > 1) throw new CheckFailure("ambiguous");
      if (count === 1) return visible;
    }
  }, "missing", state);
}

async function selectVisibleLabel(field, label, state) {
  // Identify the option itself so disabled, hidden or duplicate labels cannot select a different row.
  const option = await poll(async () => {
    const handle = await field.evaluateHandle((select, wanted) => {
      if (select.tagName !== "SELECT") return "interaction";
      const matches = Array.from(select.options).filter(option => {
        const group = option.closest("optgroup");
        return option.label === wanted && !option.hidden && !group?.hidden &&
          getComputedStyle(option).display !== "none" && getComputedStyle(option).visibility !== "hidden" &&
          (!group || getComputedStyle(group).display !== "none");
      });
      if (!matches.length) return "missing";
      if (matches.length > 1) return "ambiguous";
      return matches[0].matches(":disabled") ? "interaction" : matches[0];
    }, label);
    if (handle.asElement()) return handle.asElement();
    const reason = await handle.jsonValue();
    await handle.dispose();
    if (reason === "ambiguous") throw new CheckFailure("ambiguous");
    if (reason !== "missing") throw new CheckFailure("interaction");
  }, "missing", state);
  try { await field.selectOption(option); }
  finally { await option.dispose(); }
}

async function checkLayout(page, frame, width, diagnostics = false) {
  // An isolated Chromium world reads native layout metrics even if the app redefines JS properties.
  const main = await page.context().newCDPSession(page);
  let child;
  try {
    const { frameTree } = await main.send("Page.getFrameTree");
    let document = frameTree.childFrames?.find(item => isAppDocument(item.frame.url))?.frame;
    if (!document) {
      child = await page.context().newCDPSession(frame);
      document = (await child.send("Page.getFrameTree")).frameTree.frame;
    }
    if (!isAppDocument(document.url)) throw new CheckFailure("navigation");
    const session = child || main;
    const { executionContextId } = await session.send("Page.createIsolatedWorld", { frameId: document.id, worldName: "lc-layout" });
    const { result, exceptionDetails } = await session.send("Runtime.evaluate", {
      contextId: executionContextId, returnByValue: true, awaitPromise: true,
      expression: "new Promise(resolve => requestAnimationFrame(() => resolve([innerWidth, document.documentElement.clientWidth, document.documentElement.scrollWidth, document.body?.scrollWidth || 0])))",
    });
    const metrics = result.value;
    if (exceptionDetails || !Array.isArray(metrics) || metrics.length !== 4 || !metrics.every(Number.isFinite) || metrics[1] <= 0)
      throw new CheckFailure("runtime");
    const [viewport, available, documentWidth, bodyWidth] = metrics;
    if (viewport > width || available > width || Math.max(documentWidth, bodyWidth) > available) {
      let detail = "";
      if (diagnostics) {
        const overflow = await session.send("Runtime.evaluate", {
          contextId: executionContextId, returnByValue: true,
          expression: `(() => {
            const avail = document.documentElement.clientWidth;
            const found = [];
            for (const el of document.querySelectorAll("*")) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && r.height > 0 && r.right > avail + 1) {
                const tag = el.tagName.toLowerCase();
                const id = el.id ? "#" + el.id : "";
                const cls = typeof el.className === "string" && el.className.trim()
                  ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "";
                found.push(tag + id + cls + "(right=" + Math.round(r.right) + ",w=" + Math.round(r.width) + ")");
                if (found.length >= 5) break;
              }
            }
            return found;
          })()`,
        }).catch(() => null);
        const culprits = Array.isArray(overflow?.result?.value) && overflow.result.value.length
          ? " 溢出元素: " + overflow.result.value.join(", ") : "";
        detail = `可用宽度 ${available}px，实际内容宽度 ${Math.max(documentWidth, bodyWidth)}px。${culprits}`;
      }
      throw new CheckFailure("overflow", "browser", detail);
    }
  } finally {
    if (child) await child.detach().catch(() => {});
    await main.detach().catch(() => {});
  }
}

async function inspectFrame(frame, step, reason) {
  if (!frame) return "";
  try {
    const info = await Promise.race([
      frame.evaluate(() => {
        const visible = el => {
          if (!el || el.hidden) return false;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const controls = [];
        for (const el of document.querySelectorAll("button,a,[role='button'],[role='tab'],[role='link'],input,select,textarea,label")) {
          if (!visible(el)) continue;
          const label = el.getAttribute("aria-label") || (el.labels?.[0]?.innerText) || el.innerText || el.getAttribute("placeholder") || "";
          const name = label.replace(/\s+/g, " ").trim().slice(0, 32);
          if (name && !controls.includes(name)) controls.push(name);
          if (controls.length >= 14) break;
        }
        const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 220);
        return { controls, text };
      }),
      delay(600, null),
    ]);
    const parts = [];
    if (step) {
      const target = step.target ? ` "${step.target}"` : "";
      parts.push(`失败动作: ${step.action}${target}`);
    }
    if (info?.controls?.length && ["missing", "ambiguous", "interaction"].includes(reason))
      parts.push(`当前可见控件: [${info.controls.join(" | ")}]`);
    if (info?.text && ["assertion", "missing"].includes(reason))
      parts.push(`页面可见文本摘录: ${info.text}`);
    return cleanDiagnostic(parts.join("；"));
  } catch { return ""; }
}

async function interact(page, frame, step, viewport, state, diagnostics) {
  const { action, target, value } = step;
  if (action === "layout") return checkLayout(page, frame, dimensions[viewport].width, diagnostics);
  const text = frame.getByText(target, { exact: true });
  if (action === "expectText")
    return poll(() => text.filter({ visible: true }).count(), "assertion", state);
  // A wrapping <label> can contain every option's text. Accessibility names correctly
  // exclude that text from the native select's label.
  const options = { name: target, exact: true };
  const field = frame.getByLabel(target, { exact: true })
    .or(frame.getByRole("combobox", options)).or(frame.getByRole("listbox", options));
  if (action === "click") {
    const named = actionRoles.reduce((found, role) => found.or(frame.getByRole(role, options)), field);
    const control = await oneVisible([named, text], state);
    // An inner span or associated field label names the same action. A separate piece of
    // matching text might be another custom button, even when the app omitted a role.
    const handle = await control.elementHandle();
    try {
      const separate = await text.filter({ visible: true }).evaluateAll((nodes, control) => {
        const naming = (control.getAttribute("aria-labelledby") || "").split(/\s+/)
          .map(id => control.ownerDocument.getElementById(id)).filter(Boolean);
        return nodes.some(node => !control.contains(node) && !node.contains(control) &&
          node.closest("label")?.control !== control && !naming.some(label => label.contains(node)));
      }, handle);
      if (separate) throw new CheckFailure("ambiguous");
    } finally { await handle.dispose(); }
    return viewport === "mobile" ? control.tap() : control.click();
  }
  const control = await oneVisible([field], state);
  if (action === "fill") return control.fill(value);
  if (action === "select") return selectVisibleLabel(control, value, state);
  let lastActual;
  try {
    return await poll(async () => {
      lastActual = await control.inputValue();
      return lastActual === value;
    }, "assertion", state);
  } catch (error) {
    if (diagnostics && error instanceof CheckFailure && !error.diagnostic) {
      error.diagnostic = cleanDiagnostic(`字段 "${target}" 实际值为 "${lastActual ?? ""}"，预期为 "${value}"`);
    }
    throw error;
  }
}

async function verifyPage(page, work, scenario, moduleText, callBackend, state, fail, advance, diagnostics) {
  const context = page.context();
  let loading = false, rootRequestAllowed = false;
  context.on("page", popup => {
    fail("navigation");
    void popup.close().catch(() => {});
  });
  page.on("pageerror", err => fail("runtime", "browser", diagnostics ? `页面未捕获 JS 异常: ${err?.message || err}` : ""));
  page.on("crash", () => fail("runtime"));
  page.on("worker", () => fail("navigation"));
  page.on("frameattached", frame => { if (frame.parentFrame() !== page.mainFrame()) fail("navigation"); });
  page.on("download", download => { fail("navigation"); void download.cancel().catch(() => {}); });
  page.on("console", message => {
    if (message.type() !== "error") return;
    const content = message.text();
    if (/Blocked form submission.*allow-forms/i.test(content)) fail("interaction", "browser", diagnostics ? `表单提交被拦截: ${content}` : "");
    else if (/frame-src|form-action|allow-popups|unsafe attempt to initiate navigation/i.test(content)) fail("navigation", "browser", diagnostics ? `非法跳转或策略拦截: ${content}` : "");
    else if (/^(about:srcdoc|blob:null\/)/.test(message.location().url) && !/Content Security Policy/i.test(content)) fail("runtime", "browser", diagnostics ? `控制台报错: ${content}` : "");
  });
  page.on("framenavigated", frame => {
    const url = frame.url();
    if (frame === page.mainFrame()) {
      if (!loading || url !== rootURL) fail("navigation");
    } else if (frame.parentFrame() !== page.mainFrame() || (!isAppDocument(url) && !(loading && url === "about:blank"))) {
      fail("navigation");
    }
  });

  await context.routeWebSocket("**/*", socket => socket.close({ code: 1008 }));
  await context.route("**/*", async route => {
    const request = route.request();
    const reject = () => route.abort("blockedbyclient").catch(() => {});
    if (state.stopped || state.error) return reject();
    let frame;
    try { frame = request.frame(); } catch { return reject(); }
    try {
      const url = request.url(), method = request.method(), type = request.resourceType();
      if (frame === page.mainFrame() && method === "GET" && url === rootURL && type === "document" && request.isNavigationRequest() && rootRequestAllowed) {
        rootRequestAllowed = false;
        return await route.fulfill({ status: 200, headers: {
          "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
          "Content-Security-Policy": documentPolicy(work.backend), "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
        }, body: work.document });
      }
      if (work.backend && frame === page.mainFrame() && url === moduleURL && method === "GET" && type === "script")
        return await route.fulfill({ contentType: "text/javascript; charset=utf-8", body: moduleText });
      if (work.backend && frame === page.mainFrame() && url === backendURL && method === "POST" && type === "fetch") {
        state.pending++;
        try {
          const { method, path, body } = request.postDataJSON();
          const reply = await callBackend({ method, path, body });
          if (!Number.isInteger(reply?.status) || reply.status < 200 || reply.status > 599 || !Object.hasOwn(reply, "body"))
            throw new Error("invalid backend response");
          const data = JSON.stringify({ status: reply.status, body: reply.body });
          if (reply.body === undefined || Buffer.byteLength(data) > 320 * 1024) throw new Error("invalid backend body");
          return await route.fulfill({ status: 200, contentType: "application/json", body: data });
        } finally { state.pending--; state.activity = Date.now(); }
      }
      if (request.isNavigationRequest()) fail("navigation");
      return await reject();
    } catch {
      fail("runtime", "unavailable");
      return reject();
    }
  });

  async function load(reload) {
    loading = true;
    rootRequestAllowed = true;
    try {
      if (reload) await page.reload({ waitUntil: "domcontentloaded" });
      else await page.goto(rootURL, { waitUntil: "domcontentloaded" });
      const element = await page.locator("iframe").elementHandle();
      try {
        const opaque = await element.evaluate(el => el.hasAttribute("sandbox") && !el.sandbox.contains("allow-same-origin"));
        if (!opaque) throw new CheckFailure("runtime");
        const frame = await element.contentFrame();
        if (!frame) throw new CheckFailure("runtime");
        await frame.waitForURL(url => isAppDocument(url.href), { waitUntil: "domcontentloaded" });
        return frame;
      } finally { await element.dispose(); }
    } catch (error) {
      if (error?.name === "TimeoutError") throw new CheckFailure("timeout");
      throw error;
    } finally { loading = false; rootRequestAllowed = false; }
  }

  async function settle() {
    // Wait for submit/storage messages, uncaught rejections and the app's first render after an actual backend reply.
    const finished = Date.now();
    do {
      if (state.error) throw state.error;
      await delay(25);
    } while (state.pending || Date.now() - Math.max(finished, state.activity) < 100);
    if (state.error) throw state.error;
  }
  let frame = await load(false);
  state.frame = frame;
  await settle();
  for (const step of scenario.steps) {
    state.step = step;
    if (step.action === "reload") {
      frame = await load(true);
      state.frame = frame;
    } else await interact(page, frame, step, scenario.viewport, state, diagnostics);
    await settle();
    advance();
  }
}

/**
 * Runs once in a fresh offline guest. document is the trusted publishedDocument wrapper.
 * callBackend resolves generated HTTP responses ({status, body}) and rejects execution/transport failures.
 * Only trusted callers may supply a Chromium binary or the public frame module text.
 */
export async function runBrowserCheck(work, callBackend, { chromium, executablePath, channel, frameModule, diagnostics = false } = {}) {
  const scenario = parseBrowserScenario(work);
  const total = Array.isArray(work?.steps) ? work.steps.length : 0;
  const viewport = work?.viewport === "mobile" ? "mobile" : "desktop";
  let passed = 0;
  const receipt = (code, reason, diagnostic) => {
    const note = diagnostics && code === "browser" ? cleanDiagnostic(diagnostic) : "";
    return { ok: code === "ok", code, passed, total, viewport, ...(reason && { reason }), ...(note && { diagnostic: note }) };
  };
  if (!scenario || typeof work.document !== "string" || typeof work.backend !== "boolean") return receipt("browser", "interaction");
  const state = { pending: 0, activity: 0, error: null, stopped: false, frame: null, step: null };
  const deadline = Date.now() + runTimeout;
  let browser, context, timer, running = false, notify;
  const failed = new Promise(resolve => { notify = resolve; });
  function fail(reason, code = "browser", diagnostic = "") {
    if (state.stopped || state.error) return;
    state.error = new CheckFailure(reason, code, diagnostic);
    notify(state.error);
  }
  try {
    const moduleText = work.backend ? (frameModule ?? await readFile(new URL("./lc-app-frame-v1.js", import.meta.url), "utf8")) : "";
    if (work.backend && (typeof moduleText !== "string" || !moduleText || typeof callBackend !== "function")) return receipt("unavailable", "runtime");
    const engine = chromium ?? (await import("playwright-core")).chromium;
    browser = await engine.launch({ executablePath, channel, chromiumSandbox: true, timeout: 18_000 });
    browser.on("disconnected", () => fail("runtime", "unavailable"));
    timer = setTimeout(() => fail("timeout", !running || state.pending ? "unavailable" : "browser"), Math.max(1, deadline - Date.now()));
    const run = async () => {
      context = await browser.newContext({ viewport: dimensions[viewport], screen: dimensions[viewport],
        isMobile: viewport === "mobile", hasTouch: viewport === "mobile", deviceScaleFactor: viewport === "mobile" ? 3 : 1,
        ...(viewport === "mobile" && { userAgent: "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
          browser.version() + " Mobile Safari/537.36" }),
        serviceWorkers: "block", acceptDownloads: false });
      context.setDefaultTimeout(uiTimeout);
      context.setDefaultNavigationTimeout(10_000);
      const page = await context.newPage();
      running = true;
      await verifyPage(page, work, scenario, moduleText, callBackend, state, fail, () => { passed++; }, diagnostics);
    };
    const outcome = await Promise.race([run(), failed]);
    if (outcome instanceof CheckFailure) throw outcome;
    return receipt("ok");
  } catch (error) {
    passed = Math.min(passed, total - 1);
    const failure = state.error || error;
    if (failure instanceof CheckFailure) {
      let diagnostic = failure.diagnostic;
      if (diagnostics && failure.code === "browser" && !diagnostic && state.frame) {
        diagnostic = await inspectFrame(state.frame, state.step, failure.reason);
      }
      return receipt(failure.code, failure.reason, diagnostic);
    }
    if (!running) return receipt("unavailable", "runtime");
    if (/strict mode violation/.test(failure?.message)) {
      const diagnostic = diagnostics ? await inspectFrame(state.frame, state.step, "ambiguous") : "";
      return receipt("browser", "ambiguous", diagnostic);
    }
    const diagnostic = diagnostics ? await inspectFrame(state.frame, state.step, "interaction") : "";
    return receipt("browser", "interaction", diagnostic);
  } finally {
    clearTimeout(timer);
    state.stopped = true;
    if (context) await Promise.race([context.close().catch(() => {}), delay(1000, undefined, { ref: false })]);
    if (browser) await browser.close().catch(() => {});
  }
}
