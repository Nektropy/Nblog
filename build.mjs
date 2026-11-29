#!/usr/bin/env node
/**
 * 熵 / Nektropy 的静态博客生成器
 * 零依赖，只用到 Node 自带的 fs / path / http / child_process。
 *
 *   node build.mjs                  构建到 site/（--skip-images 跳过图片压缩）
 *   node build.mjs --watch          改文件自动重建
 *   node build.mjs --serve          构建后起本地服务器（配合 --watch）
 *   node build.mjs new "标题"        新建一篇文章（网址自动用标题）
 *   node build.mjs deploy           构建并发布到 GitHub Pages
 *       --repo https://github.com/你/仓库.git   指定仓库（不填就用 origin）
 *       --branch gh-pages                       目标分支
 *
 * 目录约定：
 *   content/site.json   站点配置（名字、邮箱、首页文案、关于页侧栏）
 *   content/about.md    关于页正文
 *   content/posts/*.md  文章（文件名就是网址）
 *   theme/*.html        版式
 *   theme/style.css     样式（明暗两套色值都在顶部）
 *   theme/theme.js      换灯 + 复制代码
 *   site/               生成结果（不要手改）
 */

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIR = {
  content: path.join(ROOT, "content"),
  posts: path.join(ROOT, "content", "posts"),
  theme: path.join(ROOT, "theme"),
  out: path.join(ROOT, "site"),
  deploy: path.join(ROOT, ".deploy"),
};

const read = (p) => fs.readFileSync(p, "utf8").replace(/^\uFEFF/, "");
const write = (p, s) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, s);
};
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/* ============================================================
   1. 极简模板引擎：{{变量}} {{{原样}}} {{#each}} {{#if}} {{#unless}}
   ============================================================ */

function compile(src) {
  const re = /\{\{\{([^}]+)\}\}\}|\{\{([#/]?)([^}]*)\}\}/g;
  const root = { children: [] };
  const stack = [root];
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) stack.at(-1).children.push({ type: "text", value: src.slice(last, m.index) });
    if (m[1] !== undefined) stack.at(-1).children.push({ type: "raw", path: m[1].trim() });
    else if (m[2] === "#") {
      const node = { type: "block", path: m[3].trim(), children: [] };
      stack.at(-1).children.push(node);
      stack.push(node);
    } else if (m[2] === "/") {
      if (stack.length > 1) stack.pop();
    } else stack.at(-1).children.push({ type: "var", path: m[3].trim() });
    last = re.lastIndex;
  }
  if (last < src.length) stack.at(-1).children.push({ type: "text", value: src.slice(last) });
  return root;
}

function lookup(scopes, key) {
  if (key.includes(".")) {
    const [head, ...rest] = key.split(".");
    let v = lookup(scopes, head);
    for (const p of rest) v = v == null ? undefined : v[p];
    return v;
  }
  if (key === "this" || key === ".") return scopes[0]?.this;
  for (const scope of scopes) {
    if (!scope || typeof scope !== "object") continue;
    if (key in scope) return scope[key];
    const self = scope.this;
    if (self && typeof self === "object" && key in self) return self[key];
  }
  return undefined;
}

function run(nodes, scopes) {
  let out = "";
  for (const n of nodes) {
    if (n.type === "text") out += n.value;
    else if (n.type === "var") out += esc(lookup(scopes, n.path));
    else if (n.type === "raw") out += lookup(scopes, n.path) ?? "";
    else if (n.type === "block") {
      const sp = n.path.indexOf(" ");
      const kind = sp === -1 ? n.path : n.path.slice(0, sp);
      const key = sp === -1 ? "" : n.path.slice(sp + 1).trim();
      const value = lookup(scopes, key);
      if (kind === "each") {
        if (!Array.isArray(value)) continue;
        value.forEach((item, i) => {
          const scope = { this: item, "@index": i, "@first": i === 0 };
          if (item && typeof item === "object") Object.assign(scope, item);
          out += run(n.children, [scope, ...scopes]);
        });
      } else if (kind === "if") {
        if (value) out += run(n.children, scopes);
      } else if (kind === "unless") {
        if (!value) out += run(n.children, scopes);
      }
    }
  }
  return out;
}

const templateCache = new Map();
function tpl(name, data) {
  if (!templateCache.has(name)) templateCache.set(name, compile(read(path.join(DIR.theme, name))));
  return run(templateCache.get(name).children, [data]);
}

/* ============================================================
   2. 语法高亮：够用就好，按「注释 → 字符串 → 关键字 → 数字」扫一遍
   ============================================================ */

const LANGS = {
  ts: [
    ["c", /\/\/[^\n]*/y],
    ["c", /\/\*[\s\S]*?\*\//y],
    ["s", /"(?:\\.|[^"\\])*"/y],
    ["s", /'(?:\\.|[^'\\])*'/y],
    ["s", /`(?:\\.|[^`\\])*`/y],
    [
      "k",
      /\b(?:import|from|export|default|const|let|var|function|async|await|return|if|else|for|while|do|new|try|catch|finally|throw|typeof|instanceof|class|extends|implements|interface|type|enum|of|in|as|void|never|any|unknown|string|number|boolean|true|false|null|undefined|this|super)\b/y,
    ],
    ["n", /\b\d[\d_]*(?:\.\d+)?\b/y],
    ["t", /\b[A-Z][A-Za-z0-9_]*\b/y],
    ["f", /[A-Za-z_$][\w$]*(?=\s*\()/y],
  ],
  bash: [
    ["c", /#[^\n]*/y],
    ["s", /"(?:\\.|[^"\\])*"/y],
    ["s", /'[^']*'/y],
    ["a", /\B--?[A-Za-z][\w-]*/y],
    [
      "k",
      /\b(?:cd|ls|cat|echo|grep|curl|git|npm|pnpm|node|mkdir|rm|cp|mv|sudo|export|if|then|else|fi|for|do|done|while|head|tail|find|xargs)\b/y,
    ],
    ["n", /\b\d+\b/y],
  ],
  sql: [
    ["c", /--[^\n]*/y],
    ["s", /'(?:''|[^'])*'/y],
    [
      "k",
      /\b(?:PRAGMA|SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|GROUP|ORDER|BY|LIMIT|VALUES|INTO|SET|CREATE|TABLE|INDEX|BEGIN|COMMIT|ROLLBACK|IMMEDIATE|TRANSACTION|AS|ON|AND|OR|NOT|NULL|DEFAULT|PRIMARY|KEY|INTEGER|TEXT|REAL|BLOB)\b/iy,
    ],
    ["n", /\b\d+\b/y],
  ],
  json: [
    ["s", /"(?:\\.|[^"\\])*"(?=\s*:)/y],
    ["s", /"(?:\\.|[^"\\])*"/y],
    ["k", /\b(?:true|false|null)\b/y],
    ["n", /-?\b\d+(?:\.\d+)?\b/y],
  ],
};

const LANG_ALIAS = {
  ts: "ts", typescript: "ts", js: "ts", javascript: "ts", jsx: "ts", tsx: "ts",
  bash: "bash", sh: "bash", shell: "bash", zsh: "bash", console: "bash",
  sql: "sql", sqlite: "sql",
  json: "json", jsonc: "json",
};

function highlight(code, lang) {
  const key = LANG_ALIAS[String(lang || "").toLowerCase()];
  const rules = key ? LANGS[key] : null;
  if (!rules) return esc(code);

  let out = "";
  let plain = "";
  let i = 0;
  const flush = () => {
    if (plain) out += esc(plain);
    plain = "";
  };
  while (i < code.length) {
    let matched = false;
    for (const [kind, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(code);
      if (m && m.index === i && m[0].length) {
        flush();
        out += `<span class="tok-${kind}">${esc(m[0])}</span>`;
        i += m[0].length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      plain += code[i];
      i += 1;
    }
  }
  flush();
  return out;
}

/* ============================================================
   3. Markdown：标题 / 段落 / 列表 / 引用 / 表格 / 代码块 / 行内
   ============================================================ */

function inline(text, prefix = "") {
  const codes = [];
  let s = String(text).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  // <https://...> 这种自动链接，先转成普通链接再转义
  s = s.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, url) => `[${url}](${url})`);
  s = esc(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
    if (/^(javascript|data|vbscript):/i.test(src)) return "";
    // 图片统一写 images/xxx.png，不用管当前页面在第几层
    const path = src.startsWith("images/") ? prefix + src : src;
    return `<img src="${path}" alt="${alt}" loading="lazy">`;
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    if (/^(javascript|data|vbscript):/i.test(href)) return label;
    // 站外链接新开一个标签页，站内链接照常跳转
    const outside = /^(https?:)?\/\//i.test(href) || /^https?:/i.test(href);
    const attrs = outside ? ' target="_blank" rel="noopener noreferrer"' : "";
    return `<a href="${href}"${attrs}>${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
  return s;
}

/**
 * 段落内的换行：默认只是折行，不当 <br>。
 * 想真的换行，在行尾留两个空格（或一个反斜杠）。
 * 中文之间不加空格，英文之间补一个。
 */
const CJK = /[\u4e00-\u9fff\u3000-\u303f\uff01-\uff60]/;
function joinSoft(lines) {
  let out = "";
  let pendingBreak = false;
  for (let i = 0; i < lines.length; i++) {
    const hard = /(?: {2,}|\\)\s*$/.test(lines[i]);
    const line = lines[i].replace(/(?: {2,}|\\)\s*$/, "");
    if (i > 0) {
      if (pendingBreak) out += "\u0001";
      else {
        const prev = out.slice(-1);
        const next = line.charAt(0);
        out += CJK.test(prev) && CJK.test(next) ? "" : " ";
      }
    }
    out += line;
    pendingBreak = hard;
  }
  return out;
}

/** 把 \u0001 标记换成真的换行标签（在 inline 之后调用，避免被转义） */
const hardBreaks = (html) => html.replace(/\u0001/g, "<br>");

function parseFrontmatter(src) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  if (!m) return { data: {}, body: src };
  const data = {};
  let listKey = null;
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const item = /^\s*-\s+(.*)$/.exec(raw);
    if (item && listKey) {
      data[listKey].push(item[1].trim());
      continue;
    }
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(raw);
    if (!kv) continue;
    const [, k, v] = kv;
    if (v === "") {
      data[k] = [];
      listKey = k;
      continue;
    }
    listKey = null;
    if (/^\[.*\]$/.test(v)) {
      data[k] = v
        .slice(1, -1)
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    } else if (/^(true|false)$/i.test(v)) data[k] = /^true$/i.test(v);
    else if (/^-?\d+(\.\d+)?$/.test(v)) data[k] = Number(v);
    else data[k] = v.replace(/^["']|["']$/g, "");
  }
  return { data, body: src.slice(m[0].length) };
}

function renderMarkdown(src, prefix = "") {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const toc = [];
  let headingSeq = 0;
  let i = 0;

  const isBlockStart = (line) =>
    /^```/.test(line) ||
    /^#{1,6}\s/.test(line) ||
    /^>\s?/.test(line) ||
    /^([-*+]|\d+\.)\s+/.test(line) ||
    /^\|/.test(line) ||
    /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line);

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // 代码块
    // 代码块：```lang 或 ```lang 文件名
    // 也支持 4 个及以上反引号——这样能在代码块里演示代码块
    const fence = /^(`{3,})([^\s`]*)\s*(.*)$/.exec(line);
    if (fence) {
      const ticks = fence[1];
      const closing = new RegExp("^`{" + ticks.length + ",}\\s*$");
      const lang = fence[2] || "";
      const label = (fence[3] || "").trim() || lang || "text";
      const buf = [];
      i++;
      while (i < lines.length && !closing.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(
        `<div class="code"><div class="code-bar"><span class="lang">${esc(label)}</span>` +
          `<button class="copy" type="button">复制</button></div><pre><code>${highlight(buf.join("\n"), lang)}</code></pre></div>`
      );
      continue;
    }

    // 标题
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      // 每个标题都要有唯一 id：h3 也参与编号，否则连续的 h3 会撞车
      const id = `s${++headingSeq}`;
      if (level === 2) toc.push({ id, text: h[2].replace(/[*`]/g, "").trim() });
      out.push(`<h${level} id="${id}">${inline(h[2], prefix)}</h${level}>`);
      i++;
      continue;
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    // 引用
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      const paras = buf
        .join("\n")
        .split(/\n\s*\n/)
        .map((p) => `<p>${hardBreaks(inline(joinSoft(p.split("\n")), prefix))}</p>`);
      out.push(`<blockquote>${paras.join("")}</blockquote>`);
      continue;
    }

    // 表格
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
      const cells = (row) =>
        row.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const head = cells(lines[i]);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head
          .map((c) => `<th>${inline(c, prefix)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c, prefix)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`
      );
      continue;
    }

    // 列表
    const listStart = /^([-*+]|\d+\.)\s+/.exec(line);
    if (listStart) {
      const ordered = /\d/.test(listStart[1]);
      const items = [];
      while (i < lines.length && /^([-*+]|\d+\.)\s+/.test(lines[i])) {
        let text = lines[i].replace(/^([-*+]|\d+\.)\s+/, "");
        i++;
        while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i]) && /^\s{2,}/.test(lines[i])) {
          text += " " + lines[i].trim();
          i++;
        }
        items.push(`<li>${inline(text, prefix)}</li>`);
      }
      out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      continue;
    }

    // 段落
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
    out.push(`<p>${hardBreaks(inline(joinSoft(buf), prefix))}</p>`);
  }

  return { html: out.join("\n"), toc };
}

/* ============================================================
   4. 工具：日期、字数
   ============================================================ */

const CN_MONTHS = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];

function dateParts(iso) {
  // 支持三种写法：
  //   2026-11-28            当天 00:00
  //   2026-11-28 21:30      带时间，同一天也能分出先后
  //   2026-11-28T21:30      同上（ISO 的写法）
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(String(iso).trim());
  if (!m) throw new Error(`date 格式不对：「${iso}」。应该写成 2026-11-28 或 2026-11-28 21:30`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const hasTime = m[4] !== undefined;
  const hh = hasTime ? Number(m[4]) : 10;
  const mm = hasTime ? Number(m[5]) : 0;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) throw new Error(`date 日期不合法：「${iso}」`);
  if (hh > 23 || mm > 59) throw new Error(`date 时间不合法：「${iso}」`);

  const pad = (n) => String(n).padStart(2, "0");
  return {
    year: y,
    month: mo,
    day: d,
    hasTime,
    time: hasTime ? `${pad(hh)}:${pad(mm)}` : "",
    // 排序用：同一天靠时间分先后
    sortKey: `${y}-${pad(mo)}-${pad(d)}T${pad(hh)}:${pad(mm)}`,
    dot: `${y} · ${pad(mo)} · ${pad(d)}${hasTime ? "\u3000" + pad(hh) + ":" + pad(mm) : ""}`,
    short: `${pad(mo)} · ${pad(d)}`,
    monthCn: CN_MONTHS[mo - 1],
    rfc822: new Date(y, mo - 1, d, hh, mm, 0).toUTCString(),
  };
}

function countWords(body) {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*`|\-]/g, " ");
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (text.match(/[A-Za-z][A-Za-z0-9'’-]*/g) || []).length;
  return cjk + latin;
}

/** 摘要不手写：取正文第一段，去掉标记，按字数截断 */
function makeExcerpt(body, limit = 80) {
  const plain = body
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`>|]/g, "")
    .replace(/^[ \t]*[-*+][ \t]+/gm, "")
    .trim();
  const para = plain.split(/\n\s*\n/).find((p) => p.trim().length > 0) || "";
  const flat = para.replace(/\s+/g, " ").trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit);
  return cut.replace(/[，。、；：,.\s]+$/, "") + "…";
}

/* ============================================================
   5. 读取内容
   ============================================================ */

const SITE = JSON.parse(read(path.join(DIR.content, "site.json")));

function loadPosts() {
  const files = fs.readdirSync(DIR.posts).filter((f) => f.endsWith(".md"));
  const posts = files.map((file) => {
    const slug = file.replace(/\.md$/, "");
    const { data, body } = parseFrontmatter(read(path.join(DIR.posts, file)));
    if (!data.title) throw new Error(`${file} 缺少 title`);
    if (!data.date) throw new Error(`${file} 缺少 date`);
    const md = renderMarkdown(body, "../");
    const words = data.words ? Number(data.words) : countWords(body);
    const tags = Array.isArray(data.tags) ? data.tags : [];
    const hasCode = /```\s*\w*\n[\s\S]*?```/.test(body);
    const dates = dateParts(data.date);
    return {
      slug,
      file,
      title: data.title,
      date: data.date,
      sortKey: dates.sortKey,
      tags,
      kind: tags[0] || "随笔",
      draft: data.draft === true,
      words,
      excerpt: makeExcerpt(body),
      preview: makeExcerpt(body, 150),
      coded: hasCode,
      toc: md.toc,
      body: md.html,
      url: `posts/${slug}.html`,
    };
  });
  posts.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : a.slug.localeCompare(b.slug)));
  // 场次号：从最早的算起，sceneBase 之前的都算「前史」，这样新文章不会改动旧编号
  const base = Number(SITE.sceneBase) || 0;
  posts.forEach((p, i) => {
    Object.assign(p, {
      ...dateParts(p.date),
      index: i,
      scene: base + (posts.length - i),
      sceneLabel: `第 ${base + (posts.length - i)} 场`,
      no: String(base + (posts.length - i)).padStart(6, "0"),
      tagLine: p.tags.join(" / "),
      codeLabel: p.coded ? "含代码" : "没有代码",
    });
  });
  return posts;
}

/* ============================================================
   5.5 图片：压缩 + 缓存
   ------------------------------------------------------------
   原图永远不动，压缩结果进 .cache/images/，再复制到 site/images/。
   有 Pillow 的 python / ImageMagick / ffmpeg 就用，都没有就原样复制。
   ============================================================ */

const SKIP_IMAGES = process.argv.includes("--skip-images");

const IMG = {
  maxWidth: Number(SITE.imageMaxWidth) || 1600,
  quality: Number(SITE.imageQuality) || 82,
  minBytes: 40 * 1024,
};

const IMG_CACHE_DIR = path.join(ROOT, ".cache", "images");
const IMG_CACHE_INDEX = path.join(ROOT, ".cache", "images.json");

const PY_RESIZE = `
import sys
from PIL import Image
src, dst, maxw, quality = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src)
if maxw and im.width > maxw:
    im = im.resize((maxw, max(1, round(im.height * maxw / im.width))), Image.LANCZOS)
low = dst.lower()
if im.mode in ("RGBA", "LA", "P") and low.endswith((".jpg", ".jpeg")):
    im = im.convert("RGB")
if low.endswith((".jpg", ".jpeg")):
    im.save(dst, "JPEG", quality=quality, optimize=True, progressive=True, subsampling=2)
elif low.endswith(".webp"):
    im.save(dst, "WEBP", quality=quality, method=6)
elif low.endswith(".png"):
    im.save(dst, "PNG", optimize=True, compress_level=9)
else:
    im.save(dst)
`;

let imageToolCache;
function detectImageTool() {
  if (imageToolCache !== undefined) return imageToolCache;
  const ok = (cmd, args) => {
    try {
      execFileSync(cmd, args, { stdio: "ignore", timeout: 8000 });
      return true;
    } catch {
      return false;
    }
  };
  if (ok("python", ["-c", "import PIL"])) imageToolCache = { kind: "python", cmd: "python" };
  else if (ok("python3", ["-c", "import PIL"])) imageToolCache = { kind: "python", cmd: "python3" };
  else if (ok("magick", ["-version"])) imageToolCache = { kind: "magick", cmd: "magick" };
  else if (ok("ffmpeg", ["-version"])) imageToolCache = { kind: "ffmpeg", cmd: "ffmpeg" };
  else imageToolCache = null;
  return imageToolCache;
}

function runTool(tool, src, dest) {
  const opts = { stdio: "ignore", timeout: 90000 };
  if (tool.kind === "python") {
    execFileSync(tool.cmd, ["-c", PY_RESIZE, src, dest, String(IMG.maxWidth), String(IMG.quality)], opts);
  } else if (tool.kind === "magick") {
    execFileSync(
      tool.cmd,
      [src, "-auto-orient", "-resize", `${IMG.maxWidth}x${IMG.maxWidth}>`, "-strip", "-quality", String(IMG.quality), dest],
      opts
    );
  } else {
    execFileSync(
      tool.cmd,
      ["-y", "-loglevel", "error", "-i", src, "-vf", `scale='min(${IMG.maxWidth},iw)':-2`, "-q:v", "3", dest],
      opts
    );
  }
}

function loadImgIndex() {
  try {
    return JSON.parse(read(IMG_CACHE_INDEX));
  } catch {
    return {};
  }
}

/** content/images/ → site/images/，返回一行统计文字 */
function copyImages() {
  const srcDir = path.join(DIR.content, "images");
  const outDir = path.join(DIR.out, "images");
  fs.rmSync(outDir, { recursive: true, force: true });
  if (!fs.existsSync(srcDir)) return "";

  const tool = SKIP_IMAGES ? null : detectImageTool();
  const index = loadImgIndex();
  const nextIndex = {};
  const stats = { compressed: 0, reused: 0, copied: 0, failed: 0, before: 0, after: 0 };

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      const rel = path.relative(srcDir, abs).split(path.sep).join("/");
      const destAbs = path.join(outDir, rel);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });

      const stat = fs.statSync(abs);
      const ext = path.extname(entry.name).toLowerCase();
      const raster = /\.(jpe?g|png|webp)$/.test(ext);

      // 矢量图、动图、小文件、没有可用工具：原样复制
      if (!tool || !raster || stat.size < IMG.minBytes) {
        fs.copyFileSync(abs, destAbs);
        stats.copied += 1;
        if (raster) {
          stats.before += stat.size;
          stats.after += stat.size;
        }
        continue;
      }

      const sig = [stat.mtimeMs, stat.size, tool.kind, IMG.maxWidth, IMG.quality].join("|");
      const cachePath = path.join(IMG_CACHE_DIR, rel);
      const cacheOk = index[rel] === sig && fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0;

      if (cacheOk) {
        fs.copyFileSync(cachePath, destAbs);
        nextIndex[rel] = sig;
        stats.reused += 1;
      } else {
        try {
          fs.mkdirSync(path.dirname(cachePath), { recursive: true });
          runTool(tool, abs, cachePath);
          if (fs.statSync(cachePath).size >= stat.size) {
            // 压完反而更大（多半是已经是优化过的图），留原图
            fs.copyFileSync(abs, cachePath);
          }
          fs.copyFileSync(cachePath, destAbs);
          nextIndex[rel] = sig;
          stats.compressed += 1;
        } catch {
          fs.copyFileSync(abs, destAbs);
          stats.failed += 1;
          stats.before += stat.size;
          stats.after += stat.size;
          continue;
        }
      }
      stats.before += stat.size;
      stats.after += fs.statSync(destAbs).size;
    }
  };

  walk(srcDir);
  write(IMG_CACHE_INDEX, JSON.stringify(nextIndex, null, 0));

  // 清掉已经不存在的源图对应的缓存
  const prune = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        prune(abs);
        continue;
      }
      const rel = path.relative(IMG_CACHE_DIR, abs).split(path.sep).join("/");
      if (!(rel in nextIndex)) fs.rmSync(abs, { force: true });
    }
  };
  prune(IMG_CACHE_DIR);

  const size = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + "MB" : Math.round(n / 1024) + "KB");
  const parts = [];
  if (!tool && SKIP_IMAGES) parts.push("已跳过压缩（--skip-images），原样复制");
  else if (!tool) parts.push("⚠ 没找到压缩工具（装 Pillow 的 python、ImageMagick 或 ffmpeg 都行），图片原样复制");
  if (stats.compressed) parts.push(`压缩 ${stats.compressed} 张`);
  if (stats.reused) parts.push(`复用 ${stats.reused} 张`);
  if (stats.copied) parts.push(`原样 ${stats.copied} 张`);
  if (stats.failed) parts.push(`${stats.failed} 张处理失败已用原图`);
  if (stats.before && stats.after < stats.before) {
    const saved = Math.round((1 - stats.after / stats.before) * 100);
    parts.push(`${size(stats.before)} → ${size(stats.after)}（省 ${saved}%）`);
  }
  return parts.length ? "  图片：" + parts.join("，") : "";
}

/* ============================================================
   6. 生成页面
   ============================================================ */

function build() {
  templateCache.clear();
  // 样式/脚本带内容指纹：改了立刻生效，没改就继续用缓存
  const assetVersion = createHash("sha1")
    .update(read(path.join(DIR.theme, "style.css")))
    .update(read(path.join(DIR.theme, "theme.js")))
    .digest("hex")
    .slice(0, 8);
  const all = loadPosts();
  const posts = all.filter((p) => !p.draft);
  const newest = posts[0] || null;
  const hasPosts = posts.length > 0;

  const common = {
    site: SITE,
    assetVersion,
    prefix: "",
    isHome: false,
    isArchive: false,
    isAbout: false,
    year: new Date().getFullYear(),
  };

  // ---- 首页 ----
  write(
    path.join(DIR.out, "index.html"),
    tpl("layout.html", {
      ...common,
      isHome: true,
      title: SITE.title,
      description: SITE.description,
      footerNote: SITE.footer.home,
      body: tpl("home.html", {
        site: SITE,
        newest,
        posts,
        count: posts.length,
        hasPosts,
        heroTitle: (newest ? newest.title : SITE.emptyTitle || "第一场还在写")
          .replace(/\s*\|\s*/g, "<br>"),
      }),
    })
  );

  // ---- 文章 ----
  fs.rmSync(path.join(DIR.out, "posts"), { recursive: true, force: true });
  posts.forEach((post, i) => {
    const newer = posts[i - 1];
    const older = posts[i + 1];
    write(
      path.join(DIR.out, "posts", `${post.slug}.html`),
      tpl("layout.html", {
        ...common,
        prefix: "../",
        title: `${post.title} · ${SITE.name} ${SITE.en}`,
        description: post.excerpt || SITE.description,
        footerNote: SITE.footer.post,
        body: tpl("post.html", {
          site: SITE,
          post,
          hasNewer: Boolean(newer),
          hasToc: post.toc.length > 0,
          newer,
          older,
          count: posts.length,
        }),
      })
    );
  });

  // ---- 归档 ----
  const byYear = new Map();
  for (const p of posts) {
    if (!byYear.has(p.year)) byYear.set(p.year, []);
    byYear.get(p.year).push(p);
  }
  const tagCount = new Map();
  for (const p of posts) for (const t of p.tags) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  const currentYear = new Date().getFullYear();
  const years = [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, list]) => ({ year, count: list.length, posts: list, note: year < currentYear ? "" : "" }));

  write(
    path.join(DIR.out, "archive.html"),
    tpl("layout.html", {
      ...common,
      isArchive: true,
      title: `归档 · ${SITE.name} ${SITE.en}`,
      description: "全部场次，按时间倒序；也可以按标签找。",
      footerNote: SITE.footer.archive,
      body: tpl("archive.html", {
        site: SITE,
        note: SITE.archiveNote || "",
        hasPosts,
        emptyNote: SITE.emptyNote || "",
        years,
        total: posts.length,
        tags: [...tagCount.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      }),
    })
  );

  // ---- 关于 ----
  const about = parseFrontmatter(read(path.join(DIR.content, "about.md")));
  const aboutMd = renderMarkdown(about.body);
  write(
    path.join(DIR.out, "about.html"),
    tpl("layout.html", {
      ...common,
      isAbout: true,
      title: `${about.data.pageTitle || "放映员"} · ${SITE.name} ${SITE.en}`,
      description: about.data.description || SITE.description,
      footerNote: SITE.footer.about,
      body: tpl("about.html", {
        site: SITE,
        title: about.data.title || "关于",
        lead: inline(about.data.lead || ""),
        body: aboutMd.html,
        side: (SITE.aboutSide || []).map((b) => ({
          h: b.h,
          lines: b.lines.map((l) => inline(l)).join("<br>"),
        })),
      }),
    })
  );

  // ---- RSS ----
  write(
    path.join(DIR.out, "feed.xml"),
    tpl("feed.xml", {
      site: SITE,
      items: posts.map((p) => ({
        title: p.title,
        // RSS 里的链接要转成百分号编码，不然有些阅读器会认不出中文地址
        url: encodeURI(`${SITE.domain.replace(/\/$/, "")}/${p.url}`),
        date: p.rfc822,
        kind: p.kind,
        summary: p.excerpt,
      })),
      buildDate: new Date().toUTCString(),
    })
  );

  // ---- 静态资源：theme/ 里除模板以外的文件，原样搬到 site/assets/ ----
  const assetOut = path.join(DIR.out, "assets");
  fs.rmSync(assetOut, { recursive: true, force: true });
  const copyStatic = (from, to) => {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dest = path.join(to, entry.name);
      if (entry.isDirectory()) copyStatic(src, dest);
      else if (!/\.(html|xml)$/i.test(entry.name)) {
        // 图标要放在站点根目录，其它静态文件进 assets/
        const isIcon = /^(favicon\.(ico|svg)|apple-touch-icon\.png)$/i.test(entry.name);
        const target = isIcon ? path.join(DIR.out, entry.name) : dest;
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(src, target);
      }
    }
  };
  copyStatic(DIR.theme, assetOut);

  // ---- 图片：content/images/ → site/images/（顺带压缩）----
  const imgReport = copyImages();

  const kb = (fs.statSync(path.join(DIR.out, "index.html")).size / 1024).toFixed(1);
  console.log(
    hasPosts
      ? `✓ 构建完成：${posts.length} 篇 → site/（首页 ${kb}KB，最新一篇「${newest.title}」，第 ${newest.scene} 场）`
      : `✓ 构建完成：空站 → site/（首页 ${kb}KB，还没有文章，等你写第一篇）`
  );
  if (imgReport) console.log(imgReport);
}

/* ============================================================
   7. 新建文章
   ============================================================ */

/* 用标题当网址：只去掉文件名里不能用的字符，中文保留 */
function slugify(title) {
  const cleaned = String(title)
    .normalize("NFKC") // 全角字母数字先转成半角（４００ → 400）
    .replace(/[\\/:*?"<>|]/g, " ") // Windows 文件名不允许的字符
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[.。]/g, "") // 结尾的点在 Windows 上会被吃掉
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .trim();
  const cut = Array.from(cleaned).slice(0, 60).join("").replace(/[-_]+$/, "");
  if (!cut) return "";
  // Windows 的保留名
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cut)) return `${cut}1`;
  return cut;
}

function newPost(title, slugArg) {
  const today = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const iso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())} ${pad(
    today.getHours()
  )}:${pad(today.getMinutes())}`;
  const slug = (slugArg || "").trim() || slugify(title) || `post-${iso.slice(0, 10).replace(/-/g, "")}`;
  const file = path.join(DIR.posts, `${slug}.md`);
  if (fs.existsSync(file)) {
    console.error(`\n已经有一篇叫这个名字的文章：content/posts/${slug}.md
改个标题，或者先去改那一篇。
如果想保留标题、只换网址：node build.mjs new "${title}" 另一个网址`);
    process.exit(1);
  }
  const tplText = `---
title: ${title}
date: ${iso}
tags: [随笔]
---

第一段。首页列表和 RSS 会用这一段当摘要，所以第一段尽量把话说明白。

## 第一个小标题

支持 **粗体**、*着重号*、\`行内代码\`、[链接](https://example.com)。

- 列表
- 列表

\`\`\`
代码块：三个反引号开头，后面可以写语言（ts / bash / sql / json）
\`\`\`

## 第二个小标题

写完运行 \`node build.mjs\`，本地预览用 \`node build.mjs --watch --serve\`。
`;
  write(file, tplText);
  console.log(`\n✓ 已建好：content/posts/${slug}.md`);
  console.log(`  线上地址：/posts/${slug}.html`);
  if (/[^\x00-\x7f]/.test(slug)) {
    console.log("  （中文网址在浏览器地址栏里会显示成 %E7%94%A8… 这种编码，能正常打开）");
  }
  console.log(`\n下一步：
  1. 打开这个文件，把标题下面的正文写成你自己的
  2. 看效果：node build.mjs --watch --serve  →  http://localhost:8000
  3. 发布：node build.mjs deploy（或双击 deploy.cmd）`);
}

/* 交互式：直接 node build.mjs new 或双击 new-post.cmd 时走这里 */
async function newPostInteractive() {
  const readline = await import("node:readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });

  // 先把「行」的监听挂上，再提问。否则粘贴/管道输入会在提问前丢失。
  const buffered = [];
  let waiting = null;
  let closed = false;
  rl.on("line", (line) => {
    if (waiting) {
      const done = waiting;
      waiting = null;
      done(line);
    } else buffered.push(line);
  });
  rl.on("close", () => {
    closed = true;
    if (waiting) {
      const done = waiting;
      waiting = null;
      done(null);
    }
  });

  const ask = (question) =>
    new Promise((resolve) => {
      rl.output.write(question);
      if (buffered.length) return resolve(buffered.shift());
      if (closed) return resolve(null);
      waiting = (line) => resolve(line === null ? null : line.trim());
    });

  console.log("\n新建一篇文章（Ctrl+C 放弃）\n");
  const title = await ask("标题：");
  if (!title) {
    console.log("没写标题，算了。");
    rl.close();
    return;
  }
  rl.close();
  newPost(title);
}

/* ============================================================
   8. 一键发布到 GitHub Pages
   ------------------------------------------------------------
   做法：构建 → 把 site/ 拷到临时目录 .deploy → 在那里建一个
   只含生成结果的分支 → 强制推送到远端。主仓库的历史不会被污染。
   ============================================================ */

function git(args, opts = {}) {
  return execFileSync("git", args, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    stdio: opts.stdio || ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "1" },
  });
}

const flag = (list, name) => {
  const hit = list.find((a) => a === name || a.startsWith(`${name}=`));
  if (!hit) return "";
  return hit.includes("=") ? hit.slice(hit.indexOf("=") + 1) : list[list.indexOf(hit) + 1] || "";
};

function deploy(argv) {
  const started = Date.now();
  build();

  try {
    git(["--version"]);
  } catch {
    console.error("✗ 没找到 git。先安装 Git 并确保命令行能运行 git。");
    process.exit(1);
  }

  // 远端地址：--repo > 当前仓库的 origin
  let remote = flag(argv, "--repo");
  if (!remote) {
    try {
      remote = git(["remote", "get-url", "origin"]).trim();
    } catch {
      remote = "";
    }
  }
  if (!remote) {
    console.error(`✗ 还不知道要发到哪个仓库。两种办法：

  1) 这个目录已经是 git 仓库的话，加一个远端：
       git remote add origin https://github.com/你的用户名/仓库名.git

  2) 或者直接告诉我：
       node build.mjs deploy --repo https://github.com/你的用户名/仓库名.git

  还没有仓库的话，先去 GitHub 新建一个空仓库（不要勾选 README）。`);
    process.exit(1);
  }

  const branch = flag(argv, "--branch") || "gh-pages";
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  const message = flag(argv, "--message") || `deploy: ${stamp}`;

  // 组装一份干净的发布目录
  fs.rmSync(DIR.deploy, { recursive: true, force: true });
  fs.mkdirSync(DIR.deploy, { recursive: true });
  fs.cpSync(DIR.out, DIR.deploy, { recursive: true });
  fs.writeFileSync(path.join(DIR.deploy, ".nojekyll"), "");
  if (SITE.cname) fs.writeFileSync(path.join(DIR.deploy, "CNAME"), `${SITE.cname}\n`);

  const identity = [
    "-c", `user.name=${SITE.gitName || SITE.name}`,
    "-c", `user.email=${SITE.gitEmail || SITE.email}`,
  ];

  try {
    git(["init", "-q", "--initial-branch", branch], { cwd: DIR.deploy });
  } catch {
    git(["init", "-q"], { cwd: DIR.deploy });
    git(["checkout", "-q", "-B", branch], { cwd: DIR.deploy });
  }
  git(["add", "-A"], { cwd: DIR.deploy });
  git([...identity, "commit", "-q", "-m", message], { cwd: DIR.deploy });
  git(["remote", "add", "origin", remote], { cwd: DIR.deploy });

  console.log(`→ 推送到 ${remote} 的 ${branch} 分支…`);
  try {
    git(["push", "-f", "origin", branch], { cwd: DIR.deploy, stdio: "inherit" });
  } catch {
    console.error(`✗ 推送失败。常见原因：
  · 还没登录 GitHub：第一次推送会让你输入账号 / token（密码填 Personal Access Token）
  · 仓库地址写错了，或者没有权限
  · 分支受保护，不允许强推（去 Settings → Branches 关掉保护）
发布目录保留在 .deploy/，修好之后可以手动再推：cd .deploy && git push -f origin ${branch}`);
    process.exit(1);
  }

  // 猜一下 Pages 地址
  const m = /github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/i.exec(remote.replace(/\.git$/, ""));
  const user = m ? m[1] : "";
  const repoName = m ? m[2] : "";
  const url = user && repoName
    ? repoName.toLowerCase() === `${user.toLowerCase()}.github.io`
      ? `https://${user}.github.io/`
      : `https://${user}.github.io/${repoName}/`
    : "";

  fs.rmSync(DIR.deploy, { recursive: true, force: true });

  console.log(`\n✓ 已发布（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
  if (url) console.log(`  地址：${url}（第一次要等 1-2 分钟，之后每次约 30 秒）`);
  console.log(`\n第一次使用需要开启 Pages（只做一次）：
  仓库 → Settings → Pages → Build and deployment
  Source 选「Deploy from a branch」，分支选 ${branch}，目录选 / (root)，保存。`);
}

/* ============================================================
   9. CLI
   ============================================================ */

const args = process.argv.slice(2);
const cmd = args[0];

if (cmd === "new") args[1] ? newPost(args[1], args[2]) : await newPostInteractive();
else if (cmd === "deploy") deploy(args.slice(1));
else if (cmd === "help" || cmd === "--help" || cmd === "-h") {
  console.log(`用法：
  node build.mjs                 构建到 site/
  node build.mjs --watch         改文件自动重建
  node build.mjs --serve         本地预览（可和 --watch 一起用）
  node build.mjs new ["标题"]      新建一篇文章，网址就用标题
  node build.mjs deploy          一键发布到 GitHub Pages
                                 --repo <地址>  --branch <分支>  --message <说明>`);
} else {
  build();
  if (args.includes("--watch")) {
    let timer = null;
    const rebuild = () =>
      setTimeout(() => {
        try {
          build();
        } catch (e) {
          console.error("✗ 构建失败：", e.message);
        }
      }, 120);
    for (const dir of [DIR.content, DIR.theme]) {
      fs.watch(dir, { recursive: true }, () => {
        clearTimeout(timer);
        timer = rebuild();
      });
    }
    console.log("… 正在监听 content / theme，改动会自动重建");
  }
  if (args.includes("--serve")) {
    const port = Number((args.find((a) => a.startsWith("--port=")) || "--port=8000").split("=")[1]);
    http
      .createServer((req, res) => {
        let rel = decodeURIComponent(req.url.split("?")[0]);
        if (rel.endsWith("/")) rel += "index.html";
        const file = path.join(DIR.out, rel);
        if (!file.startsWith(DIR.out)) {
          res.writeHead(403).end("forbidden");
          return;
        }
        fs.readFile(file, (err, buf) => {
          if (err) {
            res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("404");
            return;
          }
          const ext = path.extname(file);
          const type =
            { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml" }[ext] ||
            "application/octet-stream";
          res.writeHead(200, { "content-type": type }).end(buf);
        });
      })
      .listen(port, () => console.log(`… http://localhost:${port}`));
  }
}



