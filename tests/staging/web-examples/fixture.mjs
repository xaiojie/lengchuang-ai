// Only the explicitly enabled, private model fixture imports these regression examples.
import { readFileSync } from "node:fs";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");
const text = target => ({ action: "expectText", target });
const click = target => ({ action: "click", target });
const fill = (target, value) => ({ action: "fill", target, value });
const layout = { action: "layout" };
const scaleInput = { grams: "250", original: "4", target: "10" };

export const examples = [
  {
    id: "guide", title: "周末展览手册",
    prompt: "做一个周末展览的参观手册，访客点击目录能在本页切换展厅导览与开放时间，手机也能看。",
    files: { "index.html": read("guide.html") },
    steps: [text("周末展览手册"), click("展厅导览"), text("一层纸本，二层陶器"), click("开放时间"), text("周六与周日 10:00 至 18:00"), layout],
  },
  {
    id: "quiz", title: "天文小测验",
    prompt: "做一个天文小测验网页，每轮两道单选题，答完显示分数，可以再玩一次。",
    files: { "index.html": read("quiz.html") },
    steps: [text("太阳系最大的行星是哪一颗？"), click("木星"), text("月球围绕哪颗行星公转？"), click("火星"), text("答对 1 / 2 题"), click("再玩一次"), text("太阳系最大的行星是哪一颗？"), click("地球"), click("火星"), text("答对 0 / 2 题"), layout],
  },
  {
    id: "recipe", title: "烘焙配方换算",
    prompt: "做一个烘焙配方换算器，用 Python 后端按目标份数换算食材克数，原份数为零时说明原因。无需保存历史。",
    files: { "index.html": read("recipe.html"), "server.py": read("recipe.py"),
      "lengchuang.json": JSON.stringify({ format: "lengchuang.web.v1", runtime: "python", dataAccess: "visitor" }) },
    cases: [
      { method: "POST", path: "/api/scale", body: scaleInput, expectStatus: 200, expect: { at: ["grams"], equals: "625" } },
      { method: "POST", path: "/api/scale", body: { ...scaleInput, original: "0" }, expectStatus: 422, expect: { at: ["error"], equals: "原份数必须大于零" } },
    ],
    steps: [fill("原料克数", "250"), fill("原份数", "4"), fill("目标份数", "10"), click("换算"), text("需要 625 克"), fill("原份数", "0"), click("换算"), text("原份数必须大于零"), fill("原份数", "8"), click("换算"), text("需要 312.5 克"), layout],
  },
];

const parts = m => Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content }];
export function exampleTurn(body, account, tokenId) {
  if (account !== "b" || !/^[a-f0-9-]{36}$/.test(tokenId)) return null;
  const messages = body.messages || [];
  const start = messages.findLastIndex(m => m.role === "user" && !parts(m).some(p => p.type === "tool_result"));
  if (start < 0) return null;
  const app = examples.find(example => parts(messages[start]).some(p => p.type === "text" &&
    typeof p.text === "string" && p.text.trim().split("\n").at(-1) === example.prompt));
  if (!app) return null;
  const todo = status => ({ name: "todo_write", input: { todos: [{ content: "制作并试用" + app.title, status }] } });
  const check = (input, evidence) => ({ name: "check_app", input, evidence });
  const actions = [todo("in_progress"), ...Object.entries(app.files).map(([file_path, content]) => ({ name: "write", input: { file_path, content } })),
    check({ mode: "source" }, "源码结构与语法检查通过")];
  if (app.cases) actions.push(check({ mode: "api", cases: app.cases }, "隔离接口验收通过"));
  for (const viewport of ["mobile", "desktop"])
    actions.push(check({ mode: "browser", viewport, steps: app.steps }, "实测通过，共 " + app.steps.length + " 步"));
  actions.push(todo("completed"));
  const after = messages.slice(start + 1);
  const calls = after.filter(m => m.role === "assistant").flatMap(parts).filter(p => p.type === "tool_use");
  if (calls.length) {
    const previous = actions[calls.length - 1], last = after.at(-1), call = calls.at(-1);
    const result = last?.role === "user" && parts(last).find(p => p.type === "tool_result" && p.tool_use_id === call.id);
    if (!previous || call.name !== previous.name || !result || result.is_error ||
        (previous.evidence && !JSON.stringify(result.content).includes(previous.evidence)))
      return { type: "text", text: "这项测试停在尚未取得预期结果的步骤。" };
  }
  const next = actions[calls.length];
  return next ? { type: "tool_use", id: app.id + "_" + tokenId.slice(0, 8) + "_" + calls.length, name: next.name, input: next.input } :
    { type: "text", text: app.title + "已完成，手机与桌面实测均通过。" };
}
