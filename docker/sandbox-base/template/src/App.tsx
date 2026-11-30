export default function App() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-indigo-50/40 p-6">
      <div className="max-w-md w-full rounded-2xl bg-white p-8 shadow-sm border border-slate-200/80 text-center space-y-3">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 font-semibold">
          AI
        </div>
        <h1 className="text-lg font-semibold text-slate-900">全栈沙箱已就绪</h1>
        <p className="text-sm text-slate-500">
          棱创AI 正在为你编写前端页面与后端 API 服务，代码写入后此处会自动热更新。
        </p>
      </div>
    </main>
  );
}
