import {useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {AppFrame, TrialFrame} from "../../components/studio/AppFrame";
import {ProjectTools} from "../../components/studio/ProjectTools";
import {defaultSelection} from "../../lib/models";

const id = location.pathname.split("/").at(-1);
const fixture = () => fetch("/fixture/" + id).then(response => response.json());
const initial = await fixture();

function Studio() {
  const [tool, setTool] = useState("preview");
  const [previewVersion, setPreviewVersion] = useState(null);
  const [data, setData] = useState(initial);
  const backButton = useRef(null);
  async function load() {
    const next = await fixture();
    setData(next);
    return next;
  }
  return <ProjectTools id={id} threadId={id} title="虚构客户 CRM" data={data} load={load}
    expanded tool={tool} setTool={setTool} onSelect={setTool} onCollapse={() => setTool(null)}
    previewVersion={previewVersion} setPreviewVersion={setPreviewVersion} backButton={backButton} model={defaultSelection} />;
}

function FrameFixture() {
  const [result, setResult] = useState("starting");
  // Keep the real trial frame mounted here so the driver can check its policy after startup.
  if (location.pathname.startsWith("/trial/")) return <>
    <TrialFrame html={initial.source} onResult={passed => setResult(passed ? "passed" : "failed")} />
    <output id="trial-result">{result}</output>
  </>;
  return <AppFrame html={initial.source} title="草稿对比" />;
}

createRoot(document.querySelector("#root")).render(location.pathname.startsWith("/workspace/") ? <Studio /> : <FrameFixture />);
