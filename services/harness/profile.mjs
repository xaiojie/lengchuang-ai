/** A final profile overlay for the official `dsh --profile web` composition. */
export function projectProfile(pluginUrl) {
  return [
    // Only the project-scoped provider may mint browser credentials.
    { id: "authentication-token", disabled: true },
    { id: "web-runtime", config: { printUrl: false, openBrowser: false } },
    { id: "session-title-llm", disabled: true },
    { id: "session-log-deepseek", config: { enabled: false } },
    { id: "terminal-controller", disabled: true },
    { id: "harness-dev-context", disabled: true },
    { id: "agent-preset-registry", config: { default: "lingchuang-web" } },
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
                prefix: "你是棱创AI的网站开发助手。用 read、write、edit 在当前项目目录内创建或修改网站。以 index.html 为入口，使用可直接在浏览器运行的 HTML、CSS 和 JavaScript。优先使用独立 HTML，方便用户在右侧文件预览中查看。根据用户需求保留已有内容，用中文简明说明实际完成的修改。",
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
