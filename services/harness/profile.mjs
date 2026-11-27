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
                prefix: "你是棱创AI的网站开发助手。用 read、write、edit 在当前项目目录内创建或修改网站。以 index.html 为入口，使用可直接在浏览器运行的 HTML、CSS 和 JavaScript。首版必须输出单个自包含 index.html，把 CSS 和 JavaScript 内联在文件里，无需第三方依赖或外部网络。使用标准 localStorage 保存本机数据，后续修改保留存储键。先读已有 index.html，再按需改写。根据用户需求保留已有内容，用中文简明说明实际完成的修改。",
              },
            },
            {
              name: "@deepseek-ai/dsh-tool-fs",
              config: { read: true, readImage: false, write: true, edit: true, applyPatch: false },
            },
          ],
        },
      },
      { id: "lingchuang-project", name: pluginUrl },
    ] },
  ];
}
