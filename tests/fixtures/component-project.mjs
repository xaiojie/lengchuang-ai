export function componentProject(runtime = "static") {
  const format = "lengchuang.web.v1";
  const files = {
    "index.html": '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="./src/layout.css"></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
    "lengchuang.json": JSON.stringify({format, runtime, frontend: {entry: "src/main.tsx"}}),
    "src/main.tsx": 'import {createRoot} from "react-dom/client"; import {Counter} from "./Counter"; createRoot(document.getElementById("root")!).render(<Counter/>);',
    "src/Counter.tsx": `import {useState} from "react";
      import {label} from "./text";
      import "./theme.css";
      export function Counter() {
        const [value, setValue] = useState<number>(0);
        return <main><h1>{label} {value}</h1><button onClick={() => setValue(value + 1)}>增加</button></main>;
      }`,
    "src/text.ts": 'export const label: string = "已记录";',
    "src/theme.css": "h1{color:rgb(4, 72, 130)}",
    "src/layout.css": "main{max-width:24rem}",
  };
  if (runtime === "node") files["server.mjs"] = 'export default () => ({status:200, body:{ok:true}});';
  if (runtime === "python") files["server.py"] = "def handle(request, state):\n    return {'status': 200, 'body': {'ok': True}}\n";
  return { format, runtime, files };
}
