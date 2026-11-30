import { STATUS_CODES } from "node:http";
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

// Only compact project diagnostics cross the opt-in channel. Strip request parameters,
// credentials and structured payloads even when app error text echoes them.
function cleanDiagnostic(text, max = MAX_BROWSER_DIAGNOSTIC) {
  if (typeof text !== "string") return "";
  const cleaned = text
    .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1[隐藏]@")
    .replace(/((?:https?:\/\/|\/)[^\s?#"'<>()]*)[?#][^\s"'<>()]*/gi, "$1")
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;"'<>]+/gi, "[隐藏]")
    .replace(/\b(?:sk-[\w-]{8,}|gh[pousr]_[\w-]+|eyJ[\w-]{6,}\.[\w-]+\.[\w-]+)\b/g, "[隐藏]")
    .replace(/(?:authorization|password|passwd|secret|token|api[_-]?key|密钥|密码)["']?\s*[:=：]\s*(?:"[^"]*"|'[^']*'|[^\s,;&，；}]+)/gi, "[隐藏]")
    .replace(/(?:set-cookie|cookie)\s*:\s*[^\r\n]*/gi, "[隐藏]")
    .replace(/\{\s*["'][^"']+["']\s*:[\s\S]*/g, "[省略数据]")
    .replace(/\{[^{}]*\}/g, "[省略数据]")
    .replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  return (cleaned.length > max ? cleaned.slice(0, max - 1) + "…" : cleaned).toWellFormed();
}

function apiSummary(method, path, body, reply) {
  const url = new URL(path, rootURL);
  let detail = "";
  if (reply.status >= 400) {
    const data = reply.body;
    // Accept only a designated error message. Never stringify a request or response
    // body; an endpoint may echo arbitrary input in an otherwise useful message.
    const message = data && typeof data === "object" &&
      [data.error?.message, data.error, data.message, data.detail].find(value => typeof value === "string");
    detail = message || STATUS_CODES[reply.status] || "请求失败";
    const pending = [body, ...url.searchParams.values()];
    while (pending.length) {
      const value = pending.pop();
      if (typeof value === "string" && value && detail.includes(value)) detail = detail.replaceAll(value, "[隐藏]");
      else if (value && typeof value === "object") pending.push(...Object.values(value));
    }
  }
  return cleanDiagnostic(method + " " + cleanDiagnostic(url.pathname, 56) + " " + reply.status +
    (detail ? " " + cleanDiagnostic(detail, 48) : ""), 106);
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

// Playwright runs this selector in its isolated world. The same DOM readers supply
// bounded private diagnostics. All selectors and code are fixed by the verifier.
function renderedSelector() {
  const normalize = text => String(text || "").replace(/[\u200b\u00ad]/g, "").replace(/\s+/gu, " ").trim();
  const controlSelector = "button,a[href],summary,input:not([type=hidden]),select,textarea,[contenteditable=true],[onclick],[tabindex]," +
    ["button","link","tab","menuitem","menuitemcheckbox","menuitemradio","checkbox","radio","switch","treeitem",
      "textbox","searchbox","combobox","listbox","spinbutton","slider"].map(role => '[role="' + role + '"]').join(",");
  const regionSelector = "header,footer,nav,main,aside,article,section,form,dialog,table,fieldset,[role=dialog]," +
    "[role=region],[role=navigation],[role=main],[role=banner],[role=contentinfo]";
  const visible = el => el instanceof Element && !el.closest('[hidden],[aria-hidden="true"]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    [...el.getClientRects()].some(r => r.width > 0 && r.height > 0);
  const short = (text, limit) => normalize(text).slice(0, limit);
  const references = (el, attr) => (el.getAttribute(attr) || "").split(/\s+/)
    .map(id => el.getRootNode().getElementById?.(id)).filter(Boolean);
  const nameOf = el => normalize(references(el, "aria-labelledby").map(n => n.textContent).join(" ") ||
    el.getAttribute("aria-label") || [...el.labels || []].map(n => n.innerText).join(" ") ||
    (el.matches('input[type=button],input[type=submit],input[type=reset]') && el.value) ||
    (el.matches("input,textarea,select") ? el.placeholder : el.innerText) || el.title || "");
  // Emit contiguous visual text within one local block. Adjacent inline spans can
  // form a phrase, while cells, controls, paragraphs and flex/grid items cannot.
  function visitText(root, emit) {
    const range = document.createRange();
    let owner, firstParent, sameParent = true, content = "";
    function flush() {
      const value = normalize(content);
      if (value && owner && (sameParent || !owner.matches("html,body," + regionSelector))) emit(owner, value);
      owner = firstParent = null; sameParent = true; content = "";
    }
    function walk(el, flexItem = false) {
      if (el.matches('script,style,noscript,template,head,option,[hidden],[aria-hidden="true"]')) return;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.contentVisibility === "hidden" || Number(style.opacity) === 0) return;
      // Chromium blockifies direct flex children. Phrasing elements still form
      // one local caption or price, while cards, cells and controls start a run.
      const phrasing = flexItem && el.matches("span,b,strong,i,em,small,s,sup,sub,time,code,abbr,mark");
      const boundary = (!phrasing && !["inline","inline-block","contents"].includes(style.display)) ||
        el.matches(controlSelector + "," + regionSelector);
      if (boundary) flush();
      if (el.matches("br")) content += " ";
      if (el.matches('input[type=button],input[type=submit],input[type=reset]') && visible(el)) emit(el, normalize(el.value));
      if (el.matches("textarea,input,select")) return;
      const flex = style.display.includes("flex");
      for (const node of (el.shadowRoot || el).childNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) walk(node, flex);
        if (node.nodeType !== Node.TEXT_NODE || style.visibility !== "visible" || !node.data) continue;
        range.selectNodeContents(node);
        if (![...range.getClientRects()].some(r => r.width > 0 && r.height > 0)) continue;
        const own = normalize(node.data);
        if (own) emit(el, own);
        if (!firstParent) firstParent = owner = el;
        if (el !== firstParent) sameParent = false;
        while (owner && !owner.contains(el)) owner = owner.parentElement;
        content += node.data;
      }
      if (boundary) flush();
    }
    walk(root); flush();
  }
  function queryAll(root, selector) {
    if (selector === "self") return visible(root) ? [root] : [];
    if (selector === "sensitive") {
      const sensitive = root.matches('input[type=password]') || /password|passwd|token|secret|api.?key|cc-|one-time-code|密码|密钥/i
        .test([root.name, root.id, root.autocomplete, nameOf(root)].join(" "));
      return sensitive ? [root] : [];
    }
    const index = selector.indexOf("/");
    const mode = selector.slice(0, index), target = normalize(decodeURIComponent(selector.slice(index + 1)));
    if (!target) return [];
    const exact = new Set(), partial = new Set();
    visitText(root.body || root, (el, value) => {
      if (value !== target && !(mode === "assert" && value.includes(target))) return;
      let match = mode === "custom" ? el.closest(controlSelector) : el;
      if (mode === "assert") while (match && getComputedStyle(match).display === "contents") match = match.parentElement;
      if (!match || !visible(match)) return;
      if (mode === "custom" && (!match.matches("[onclick],[tabindex],summary,[contenteditable=true]") ||
          nameOf(match) !== target)) return;
      if (mode === "exact" && normalize(match.innerText || match.value) !== target) return;
      (value === target ? exact : partial).add(match);
    });
    const matches = exact.size ? exact : partial;
    if (mode === "assert") return matches.size ? [matches.values().next().value] : [];
    const ancestors = new Set();
    for (const el of matches) {
      for (let parent = el.parentElement; parent && !ancestors.has(parent); parent = parent.parentElement) ancestors.add(parent);
    }
    return [...matches].filter(el => !ancestors.has(el));
  }
  function sample(items, count) {
    const result = [...new Set(items.filter(Boolean))];
    if (result.length <= count) return result;
    return Array.from({ length: count }, (_, i) => result[Math.round(i * (result.length - 1) / (count - 1))]);
  }
  function snapshot() {
    const all = selector => [...document.querySelectorAll(selector)].filter(visible);
    const alerts = all('[role=alert],[role=status],[aria-live]:not([aria-live=off]),.error,.error-message,.field-error,.invalid-feedback,[data-error]')
      .map(el => short(el.innerText, 100)).filter(Boolean);
    const invalid = all('input:invalid,select:invalid,textarea:invalid,[aria-invalid=true]').map(el => {
      const hint = [...references(el, "aria-errormessage"), ...references(el, "aria-describedby")].filter(visible).map(n => n.innerText).join(" ");
      return short(nameOf(el) + " " + (el.validationMessage || "") + " " + hint, 120);
    });
    const controls = [...new Set(all(controlSelector).map(el => short(nameOf(el), 60)).filter(Boolean))];
    const samples = [], main = [];
    visitText(document.body, (el, value) => {
      if (!visible(el) || el.isContentEditable) return;
      const excerpt = value.length > 52 ? value.slice(0, 27) + "…" + value.slice(-24) : value;
      (el.closest("main,[role=main]") ? main : samples).push(excerpt);
    });
    // At most 400 one-character entries plus separators fit in a private receipt.
    const bounded = values => values.length <= 400 ? values :
      Array.from({ length: 400 }, (_, i) => values[Math.round(i * (values.length - 1) / 399)]);
    return { alerts: bounded(alerts), alertCount: alerts.length, invalid: bounded(invalid), invalidCount: invalid.length,
      controls: bounded(controls), controlCount: controls.length,
      main: sample(main, 3), samples: sample(samples, 3) };
  }
  return { queryAll, query: (root, selector) => queryAll(root, selector)[0] || null, snapshot };
}

let registration;
async function registerRenderedSelector() {
  const { selectors } = await import("playwright-core");
  registration ??= selectors.register("lcrendered", renderedSelector, { contentScript: true });
  await registration;
}

const rendered = (frame, mode, target) => frame.locator("lcrendered=" + mode + "/" +
  encodeURIComponent(target).replace(/'/g, "%27"));
function describeMatches(elements) {
  const roleOf = el => {
    if (el.hasAttribute("role")) return el.getAttribute("role");
    if (el.matches("button,summary,input:is([type=button],[type=submit],[type=reset])")) return "button";
    if (el.matches("a[href]")) return "link";
    if (el.matches("select")) return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (el.matches("input:is([type=checkbox],[type=radio])")) return el.type;
    if (el.matches("input[type=number]")) return "spinbutton";
    if (el.matches("input[type=range]")) return "slider";
    if (el.matches("textarea,input,[contenteditable=true]")) return "textbox";
    if (el.matches("option")) return "option";
    return "generic";
  };
  const label = el => {
    const names = (el.getAttribute("aria-labelledby") || "").split(/\s+/)
      .map(id => el.getRootNode().getElementById?.(id)?.textContent).filter(Boolean).join(" ");
    return names || el.getAttribute("aria-label") || "";
  };
  return elements.slice(0, 5).map(el => {
    const name = label(el) || [...el.labels || []].map(n => n.innerText).join(" ") ||
      (el.matches("input[type=submit],input[type=button],input[type=reset]") && el.value) ||
      (el.matches("input,select,textarea") ? el.placeholder : el.innerText) || el.title || "";
    const region = el.closest("header,footer,nav,main,aside,article,section,form,dialog,table,fieldset,[role=dialog],[role=region],[role=navigation],[role=main]");
    const regionName = region && (label(region) || region.querySelector("h1,h2,h3,legend,caption")?.innerText || region.id || "");
    return '<' + el.localName + '> role=' + roleOf(el) + ' name="' + name.trim().slice(0, 60) +
      '" 区域=' + (region ? region.localName + " " + regionName.trim().slice(0, 32) : "页面");
  });
}

async function oneVisible(locators, state) {
  return poll(async () => {
    for (const locator of locators) {
      const visible = locator.locator("lcrendered=self");
      const count = await visible.count();
      if (count > 1) {
        const matches = state.diagnostics ? await visible.evaluateAll(describeMatches).catch(() => []) : [];
        throw new CheckFailure("ambiguous", "browser", matches.length ? "冲突元素 " + matches.join(" | ") : "");
      }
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
      if (matches.length > 1) return matches;
      return matches[0].matches(":disabled") ? "interaction" : matches[0];
    }, label);
    if (handle.asElement()) return handle.asElement();
    const reason = await handle.evaluate(item => Array.isArray(item) ? "ambiguous" : item);
    let detail = "";
    try {
      if (reason === "ambiguous" && state.diagnostics) detail = "冲突元素 " + (await handle.evaluate(describeMatches)).join(" | ");
    } finally { await handle.dispose(); }
    if (reason === "ambiguous") throw new CheckFailure("ambiguous", "browser", detail);
    if (reason !== "missing") throw new CheckFailure("interaction");
  }, "missing", state);
  try { await field.selectOption(option); }
  finally { await option.dispose(); }
}

async function inDocumentWorld(frame, read) {
  const page = frame.page();
  // Read native DOM/layout, even when project code redefines JavaScript properties.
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
    const { executionContextId } = await session.send("Page.createIsolatedWorld", { frameId: document.id, worldName: "lc-browser-check" });
    return await read(session, executionContextId);
  } finally {
    if (child) await child.detach().catch(() => {});
    await main.detach().catch(() => {});
  }
}

async function checkLayout(frame, width, diagnostics = false) {
  return inDocumentWorld(frame, async (session, executionContextId) => {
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
  });
}

// Keep every short alert and invalid field that fits. If a busy page exceeds
// the receipt budget, distribute the sample over the page and count omissions.
function diagnosticList(values, total, limit) {
  if (!values.length) return "";
  const full = values.join(" | ");
  if (total === values.length && full.length <= limit) return full;
  const count = Math.min(values.length, Math.max(1, Math.floor((limit - 12) / 30)));
  const selected = Array.from({ length: count }, (_, i) => values[count === 1 ? values.length - 1 :
    Math.round(i * (values.length - 1) / (count - 1))]);
  const omitted = total > count ? `（另有 ${total - count} 项）` : "";
  const slot = Math.max(2, Math.floor((limit - omitted.length - 3 * (count - 1)) / count));
  return selected.map(value => cleanDiagnostic(value, slot)).join(" | ") + omitted;
}

async function privateDiagnostic(state, failure) {
  const section = (label, values, budget) => values?.length ? label + cleanDiagnostic(values.join(" | "), budget) : "";
  const snapshot = state.frame && inDocumentWorld(state.frame, async (session, contextId) => {
    const { result } = await session.send("Runtime.evaluate", {
      contextId, returnByValue: true, timeout: 500, expression: "(" + renderedSelector + ")().snapshot()",
    });
    return result.value;
  }).catch(() => null);
  const info = snapshot && await Promise.race([snapshot, delay(700, null, { ref: false })]);
  const step = state.step;
  const action = step ? `第 ${state.stepNumber}/${state.total} 步 ${step.action}` +
    (step.target ? ' "' + cleanDiagnostic(step.target, 75) + '"' : "") : "";
  const core = [action, cleanDiagnostic(failure.diagnostic, 280)];
  const controls = diagnosticList(info?.controls || [], info?.controlCount,
    ["missing", "interaction"].includes(failure.reason) ? 430 : 105);
  const context = [
    section("最近作品 API ", state.api, 330), section("页面错误 ", state.errors, 135),
    controls && "可见控件 " + controls, section("主要内容 ", info?.main, 140), section("页面文本 ", info?.samples, 100),
  ];
  const remaining = MAX_BROWSER_DIAGNOSTIC - [...core, ...context].filter(Boolean).join("；").length - 14;
  const fields = (info?.invalid || []).map(value => cleanDiagnostic(value, 120)).filter(Boolean);
  const alerts = (info?.alerts || []).map(value => cleanDiagnostic(value, 100)).filter(Boolean);
  const half = Math.floor(remaining / 2);
  const fieldBudget = Math.max(half, remaining - alerts.join(" | ").length);
  const fieldText = diagnosticList(fields, info?.invalidCount, fieldBudget);
  const alertText = diagnosticList(alerts, info?.alertCount, remaining - fieldText.length);
  return cleanDiagnostic([...core, fieldText && "表单校验 " + fieldText, alertText && "页面提示 " + alertText,
    ...context].filter(Boolean).join("；"));
}

async function interact(frame, step, viewport, state, diagnostics) {
  const { action, target, value } = step;
  if (action === "layout") return checkLayout(frame, dimensions[viewport].width, diagnostics);
  if (action === "expectText") return poll(() => rendered(frame, "assert", target).count(), "assertion", state);
  const options = { name: target, exact: true };
  // A wrapping label may include all options. The accessible name of the select
  // excludes option text. Exclude non-controls carrying a coincidental aria-label.
  const fields = frame.locator("input,textarea,select,[contenteditable=true],[role=textbox],[role=combobox],[role=listbox]");
  const labelled = frame.getByLabel(target, { exact: true });
  const field = labelled.and(fields)
    .or(frame.getByRole("combobox", options)).or(frame.getByRole("listbox", options));
  if (action === "click") {
    const named = actionRoles.reduce((found, role) => found.or(frame.getByRole(role, options)), field);
    const customLabel = labelled.and(frame.locator("[onclick],[tabindex],summary,[contenteditable=true]"));
    const explicit = named.or(customLabel).or(rendered(frame, "custom", target));
    const control = await oneVisible([explicit, rendered(frame, "exact", target)], state);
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
      const sensitive = await control.locator("lcrendered=sensitive").count();
      error.diagnostic = sensitive ? "敏感字段的值与预期不符" :
        cleanDiagnostic(`字段 "${target}" 实际值为 "${lastActual ?? ""}"，预期为 "${value}"`);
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
  function appError(reason, message) {
    if (diagnostics) {
      state.errors.push(cleanDiagnostic(message, 100));
      if (state.errors.length > 3) state.errors.shift();
    }
    fail(reason);
  }
  page.on("pageerror", err => appError("runtime", "JS 异常 " + (err?.message || err)));
  page.on("crash", () => fail("runtime", "unavailable"));
  page.on("worker", () => fail("navigation"));
  page.on("frameattached", frame => { if (frame.parentFrame() !== page.mainFrame()) fail("navigation"); });
  page.on("download", download => { fail("navigation"); void download.cancel().catch(() => {}); });
  page.on("console", message => {
    if (message.type() !== "error") return;
    const content = message.text();
    if (/Blocked form submission.*allow-forms/i.test(content)) appError("interaction", "表单提交被拦截 " + content);
    else if (/frame-src|form-action|allow-popups|unsafe attempt to initiate navigation/i.test(content)) appError("navigation", "非法跳转或策略拦截 " + content);
    else if (/^(about:srcdoc|blob:null\/)/.test(message.location().url) && !/Content Security Policy/i.test(content)) appError("runtime", "控制台报错 " + content);
  });
  page.on("framenavigated", frame => {
    const url = frame.url();
    if (isAppDocument(url) && frame.parentFrame() === page.mainFrame()) state.frame = frame;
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
          if (diagnostics) {
            state.api.push(apiSummary(method, path, body, reply));
            if (state.api.length > 3) state.api.shift();
          }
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
  for (const [index, step] of scenario.steps.entries()) {
    state.step = step;
    state.stepNumber = index + 1;
    if (step.action === "reload") {
      frame = await load(true);
      state.frame = frame;
    } else await interact(frame, step, scenario.viewport, state, diagnostics);
    await settle();
    advance();
  }
}

/**
 * Runs once in a fresh offline guest. document is the trusted publishedDocument wrapper.
 * callBackend resolves generated HTTP responses ({status, body}) and rejects execution/transport failures.
 * Only trusted callers may supply a Chromium binary or the public frame module text.
 */
export async function runBrowserCheck(work, callBackend, { chromium, executablePath, channel, frameModule, diagnostics = false,
  preparedBrowser, onPageStart, onChromiumFailure } = {}) {
  const scenario = parseBrowserScenario(work);
  const total = Array.isArray(work?.steps) ? work.steps.length : 0;
  const viewport = work?.viewport === "mobile" ? "mobile" : "desktop";
  let passed = 0;
  const receipt = (code, reason, diagnostic) => {
    const note = diagnostics && code === "browser" ? cleanDiagnostic(diagnostic) : "";
    return { ok: code === "ok", code, passed, total, viewport, ...(reason && { reason }), ...(note && { diagnostic: note }) };
  };
  const state = { pending: 0, activity: 0, error: null, stopped: false, frame: null, step: null, diagnostics, total, stepNumber: 0, api: [], errors: [] };
  const deadline = Date.now() + runTimeout;
  let browser = preparedBrowser, context, timer, running = false, startingPage = false, notify;
  let setupFailure;
  const chromiumFailed = () => setupFailure ??= Promise.resolve().then(() => onChromiumFailure?.()).catch(() => {});
  const failed = new Promise(resolve => { notify = resolve; });
  function fail(reason, code = "browser", diagnostic = "") {
    if (state.stopped || state.error) return;
    state.error = new CheckFailure(reason, code, diagnostic);
    notify(state.error);
  }
  try {
    if (!scenario || typeof work.document !== "string" || typeof work.backend !== "boolean") return receipt("browser", "interaction");
    const moduleText = work.backend ? (frameModule ?? await readFile(new URL("./lc-app-frame-v1.js", import.meta.url), "utf8")) : "";
    if (work.backend && (typeof moduleText !== "string" || !moduleText || typeof callBackend !== "function")) return receipt("unavailable", "runtime");
    await registerRenderedSelector();
    if (!browser) {
      const engine = chromium ?? (await import("playwright-core")).chromium;
      browser = await engine.launch({ executablePath, channel, chromiumSandbox: true, timeout: 18_000 });
    }
    browser.on("disconnected", async () => {
      if (state.stopped) return;
      if (!startingPage) await chromiumFailed();
      fail("runtime", "unavailable");
    });
    timer = setTimeout(() => fail("timeout", !running || state.pending ? "unavailable" : "browser"), Math.max(1, deadline - Date.now()));
    const run = async () => {
      let page;
      try {
        context = await browser.newContext({ viewport: dimensions[viewport], screen: dimensions[viewport],
          isMobile: viewport === "mobile", hasTouch: viewport === "mobile", deviceScaleFactor: viewport === "mobile" ? 3 : 1,
          ...(viewport === "mobile" && { userAgent: "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
            browser.version() + " Mobile Safari/537.36" }),
          serviceWorkers: "block", acceptDownloads: false });
        context.setDefaultTimeout(uiTimeout);
        context.setDefaultNavigationTimeout(10_000);
        page = await context.newPage();
      } catch (error) {
        await chromiumFailed();
        throw error;
      }
      startingPage = true;
      await onPageStart?.();
      running = true;
      await verifyPage(page, work, scenario, moduleText, callBackend, state, fail, () => { passed++; }, diagnostics);
    };
    const outcome = await Promise.race([run(), failed]);
    if (outcome instanceof CheckFailure) throw outcome;
    return receipt("ok");
  } catch (error) {
    passed = Math.min(passed, total - 1);
    const failure = state.error || error;
    if (!(failure instanceof CheckFailure) && !running) return receipt("unavailable", "runtime");
    const checked = failure instanceof CheckFailure ? failure :
      new CheckFailure(/strict mode violation/.test(failure?.message) ? "ambiguous" : "interaction");
    const diagnostic = diagnostics && checked.code === "browser" ? await privateDiagnostic(state, checked) : "";
    return receipt(checked.code, checked.reason, diagnostic);
  } finally {
    clearTimeout(timer);
    state.stopped = true;
    if (context) await Promise.race([context.close().catch(() => {}), delay(1000, undefined, { ref: false })]);
    if (browser) await browser.close().catch(() => {});
  }
}
