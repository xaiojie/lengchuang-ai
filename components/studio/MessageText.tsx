import { Fragment, memo, type ReactNode } from "react";

// Generation summaries use a small Markdown subset. All source text goes through React's
// normal text escaping, including HTML in paragraphs, inline code and fenced examples.
function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokens = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|~~[^~\n]+~~|!?\[[^\]\n]+\]\([^\s)]+\))/g;
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    nodes.push(text.slice(end, match.index));
    end = match.index + token.length;
    if (token.startsWith("`")) nodes.push(<code key={end}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("**") || token.startsWith("__")) nodes.push(<strong key={end}>{inline(token.slice(2, -2))}</strong>);
    else if (token.startsWith("*")) nodes.push(<em key={end}>{inline(token.slice(1, -1))}</em>);
    else if (token.startsWith("~~")) nodes.push(<del key={end}>{inline(token.slice(2, -2))}</del>);
    else {
      const split = token.indexOf("](");
      const label = token.slice(token.startsWith("!") ? 2 : 1, split);
      const href = token.slice(split + 2, -1);
      nodes.push(!token.startsWith("!") && /^https?:\/\//i.test(href)
        ? <a key={end} href={href} target="_blank" rel="noreferrer">{label}</a> : label);
    }
  }
  nodes.push(text.slice(end));
  return nodes;
}

const heading = /^\s{0,3}(#{1,6})\s+(.+)$/;
const fence = /^\s{0,3}(`{3,}|~{3,})/;
const bullet = /^\s*([-+*]|(\d{1,9})[.)])\s+(.+)$/;
const divider = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const tableRule = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());

export const MessageText = memo(function MessageText({text}: {text: string}) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"), blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = i, line = lines[i++];
    if (!line.trim()) continue;
    const code = line.match(fence), title = line.match(heading), item = line.match(bullet);
    if (code) {
      const body: string[] = [];
      const marker = code[1];
      while (i < lines.length) {
        const content = lines[i++], tail = content.trim();
        if (tail.startsWith(marker) && [...tail].every(char => char === marker[0])) break;
        body.push(content);
      }
      blocks.push(<pre key={start}><code>{body.join("\n")}</code></pre>);
    } else if (line.includes("|") && tableRule.test(lines[i] ?? "")) {
      const headers = cells(line), rows: string[][] = [];
      i++;
      while (i < lines.length && lines[i].includes("|")) rows.push(cells(lines[i++]));
      blocks.push(<div key={start} className="ws-message-table"><table><thead><tr>
        {headers.map((cell, j) => <th key={j} scope="col">{inline(cell)}</th>)}
      </tr></thead><tbody>{rows.map((row, j) => <tr key={j}>
        {row.map((cell, k) => <td key={k}>{inline(cell)}</td>)}
      </tr>)}</tbody></table></div>);
    } else if (title) {
      const Heading = title[1].length < 3 ? "h3" : "h4";
      blocks.push(<Heading key={start}>{inline(title[2].replace(/\s+#+\s*$/, ""))}</Heading>);
    } else if (divider.test(line)) {
      blocks.push(<hr key={start} />);
    } else if (item) {
      const ordered = Boolean(item[2]);
      const items = [item[3]];
      while (i < lines.length) {
        const next = lines[i].match(bullet);
        if (!next || Boolean(next[2]) !== ordered) break;
        items.push(next[3]); i++;
      }
      const children = items.map((value, j) => <li key={j}>{inline(value)}</li>);
      blocks.push(ordered ? <ol key={start} start={Number(item[2])}>{children}</ol> : <ul key={start}>{children}</ul>);
    } else {
      const body = [line];
      while (i < lines.length && lines[i].trim() && !heading.test(lines[i]) && !bullet.test(lines[i]) &&
          !fence.test(lines[i]) && !divider.test(lines[i]) && !tableRule.test(lines[i + 1] ?? "")) body.push(lines[i++]);
      blocks.push(<p key={start}>{body.map((part, j) => <Fragment key={j}>{j > 0 && <br />}{inline(part)}</Fragment>)}</p>);
    }
  }
  return <div className="turn-content ws-message-text">{blocks}</div>;
});
