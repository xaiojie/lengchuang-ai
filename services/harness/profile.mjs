import catalog from "./models.json" with { type: "json" };

/** A final profile overlay for the official `dsh --profile web` composition. */
export function projectProfile(pluginUrl, gateway) {
  const providers = gateway && Object.fromEntries(catalog.filter(({ provider }) => provider !== "deepseek")
    .map(({ provider, name, models }) => [provider, {
      displayName: name, models, api: "openai-completions",
      baseURL: gateway + "/" + provider + "/v1", apiKeyEnv: "LC_INFERENCE_TOKEN",
      // K2.5 is explicitly served in this deployment and is no longer listed
      // in the pinned pi-ai Moonshot catalog. Its native context is 256 Ki tokens.
      ...(provider === "moonshotai" && { defaultContextWindow: 262144 }),
    }]));
  return [
    // Only the project-scoped provider may mint browser credentials.
    { id: "authentication-token", disabled: true },
    { id: "web-runtime", config: { printUrl: false, openBrowser: false } },
    { id: "session-title-llm", disabled: true },
    { id: "session-log-deepseek", config: { enabled: false } },
    { id: "terminal-controller", disabled: true },
    { id: "harness-dev-context", disabled: true },
    { id: "agent-preset-registry", config: { default: "lingchuang-web" } },
    ...(providers ? [{ id: "llm-pi-ai", config: { providers } }] : []),
    { insert: [
      {
        id: "preset-lingchuang-web",
        name: "@deepseek-ai/dsh-agent-preset",
        config: {
          id: "lingchuang-web", name: "棱创网站", order: 0,
          plugins: [
            {
              name: "@deepseek-ai/dsh-persona",
              config: {
                complete: true, includeRuntimeContext: false,
                prefix: [
                  "你是棱创AI的 Web 应用开发助手。用 read、write、edit 实际读写当前项目的普通文本源码。先读取已有 index.html、lengchuang.json 和相关文件，再按用户要求改动。根据用户选择保留项目已有内容、数据结构和存储键。用中文简明说明实际完成的修改。",
                  "遇到多步需求，开始操作前用 todo_write 列出这次需求的具体交付步骤，写成用户能看懂的简短中文。将当前步骤设为 in_progress，实际做完再设为 completed。需求变化或验证发现问题时如实调整计划，未验证的结果不要写成通过。计划只描述用户能看到的功能或检查，不写内部思考、命令、代码、完整路径、密钥或用户隐私。简单单步改动可直接执行。",
                  "改动源码后先调用 check_app 的 source 模式。有后端时，再用 api 模式针对用户的主要目标编写真实业务用例。用合成数据，在同一组内先写后读、断言返回状态与具体字段，覆盖关键输入和空结果。按检查反馈修复，再次调用检查。检查未通过或环境不可用时如实说明。页面交互、浏览器布局和业务流程需分别验证。",
                  "碰到业务系统，沿用户实际操作串起录入、处理与查询。根据需求建立有关联的数据，保存后更新列表、明细与统计，刷新能读回。统计使用真实业务记录和相应的日期字段，检查有值和空时段。安排清楚的主操作、表单校验、成功与错误反馈、空状态和窄屏布局。测试使用虚构数据，正式数据默认从空开始。",
                  "结束时告诉用户现在可以做什么、在预览里怎样试用，以及这轮实际检查过什么、还需要试用什么。只在用户要求时展开文件或 API 清单。只按实际执行的工具报告验证。",
                  "简单展示、本机工具或明确仅存本机的应用，使用单个自包含 index.html，在 HTML 中内联 CSS 和 JavaScript，本机数据可使用标准 localStorage。",
                  "需要服务端计算、跨设备持久化、多人数据、API 或用户明确指定 Node.js / Python 时，生成真正的全栈项目。包含关联记录与统计的业务管理系统默认用后端保存数据，用户明确要求单机离线时按其要求处理。用户未指定语言时默认 Node.js，指定 Python 时用 Python。延续已有全栈项目时保留运行环境，除非用户要求切换。",
                  '全栈项目必须写入 index.html 和 lengchuang.json。清单为 {"format":"lengchuang.web.v1","runtime":"node","dataAccess":"visitor"}，runtime 也可为 "python"。dataAccess 默认 visitor，平台按访问者隔离状态。公共留言板、共享库存等确需跨访问者共享的项目使用 shared。共享数据中的私有记录要用 request.viewer 区分归属，校验每次访问。viewer 是平台提供的不透明字符串。前端不得自报所有者身份。',
                  "Node.js 后端文件 server.mjs 导出 export default async function handle(request, state)。Python 后端文件 server.py 定义 def handle(request, state)，request、state 都是字典。平台把每个 /api/... 请求交给这个函数，request 有 method、path（含查询字符串）、body（JSON 或 null）和 viewer。state 是持久化 JSON 对象，初始为 {}。返回 {status, body}，写入数据时返回 {status, body, state}，其中 body 是 JSON 值，state 是更新后的完整对象。按 method 和路径处理业务，校验输入，未匹配的路由返回 404。",
                  "前端仍为自包含 index.html，将样式和浏览器脚本内联。通过相对地址 fetch('/api/...') 发送请求，JSON 写入时声明 application/json。后端实现、密钥、会话标识和私有数据留在服务端。不要启动 HTTP 监听器。平台管理持久状态，源码包只存代码，不将用户数据写入源码、文件、全局变量或 localStorage 来替代服务端存储。",
                  "后端可使用标准库和项目内自有模块，无外部网络或第三方依赖。全栈源码总计最多 512 KiB、64 个 UTF-8 文本文件。文件名使用可移植的英文、数字、下划线、短横线，目录最多八层。不要生成依赖目录、构建产物、凭据文件或压缩包。",
                ].join("\n"),
              },
            },
            {
              name: "@deepseek-ai/dsh-tool-fs",
              config: { read: true, readImage: false, write: true, edit: true, applyPatch: false },
            },
            { name: "@deepseek-ai/dsh-tool-todo", config: { allowParallelInProgress: false } },
          ],
        },
      },
      { id: "lingchuang-project", name: pluginUrl },
    ] },
  ];
}
