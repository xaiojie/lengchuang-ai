// Private, read-only Docker API subset for the sandbox dashboard.
import http from "node:http";
import fs from "node:fs";

const socket = "/run/observer/monitor.sock";
const sandboxName = /^\/?lc-(?:sbx|pub)-[a-z0-9-]+$/;
function read(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({socketPath:"/run/upstream/docker.sock", path, agent:false, timeout:6500}, res => {
      const parts = []; let size = 0;
      res.on("data", part => {
        size += part.length;
        if (size > 4*1024*1024) req.destroy(Error("limit"));
        else parts.push(part);
      });
      res.on("error", reject);
      res.on("end", () => res.statusCode === 200 ? resolve(Buffer.concat(parts).toString("utf8")) : reject(Error("upstream")));
    });
    req.on("timeout", () => req.destroy(Error("timeout")));
    req.on("error", reject);
  });
}
async function list() {
  const rows = JSON.parse(await read("/containers/json?all=1"));
  return rows.filter(row => row.Names?.some(name => sandboxName.test(name))).map(row => ({
    Id:row.Id, Names:row.Names.filter(name => sandboxName.test(name)), Image:row.Image,
    State:row.State, Status:row.Status, Created:row.Created, Command:"", Labels:{}, Ports:[], Mounts:[],
    NetworkSettings:{Networks:{}}, HostConfig:{NetworkMode:""}
  }));
}
const server = http.createServer(async (req,res) => {
  const send = (code, data) => {
    res.writeHead(code, {"Content-Type":"application/json"});
    res.end(JSON.stringify(data));
  };
  try {
    if (!["GET","HEAD"].includes(req.method)) return send(403,{message:"Read-only sandbox monitor"});
    const path = (req.url || "").split("?")[0].replace(/^\/v1\.\d+(?=\/)/, "");
    if (path === "/_ping" || path === "/version") {
      const {ApiVersion,MinAPIVersion,Os,Arch,Version} = JSON.parse(await read("/version"));
      if (path === "/version") return send(200,{ApiVersion,MinAPIVersion,Os,Arch,Version});
      res.writeHead(200,{"Api-Version":ApiVersion,"Ostype":Os}); return res.end("OK");
    }
    if (path === "/containers/json") return send(200,await list());
    const match = /^\/containers\/([a-z0-9-]+)\/(stats|json)$/.exec(path);
    if (!match) return send(403,{message:"Read-only sandbox monitor"});
    const row = (await list()).find(item => item.Id === match[1] || item.Names.includes("/"+match[1]));
    if (!row || !/^[a-f0-9]{64}$/.test(row.Id)) return send(404,{message:"Sandbox not found"});
    if (match[2] === "json") return send(200,{Id:row.Id,Name:row.Names[0],State:{Status:row.State,Running:row.State==="running"}});
    return send(200,JSON.parse(await read("/containers/"+row.Id+"/stats?stream=false")));
  } catch { return send(503,{message:"Sandbox metrics temporarily unavailable"}); }
});
server.maxConnections = 16;
if (fs.existsSync(socket)) {
  if (!fs.lstatSync(socket).isSocket()) throw Error("Unexpected observer path");
  fs.unlinkSync(socket);
}
server.listen(socket, () => fs.chmodSync(socket,0o660));
