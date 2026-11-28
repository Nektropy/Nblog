# 熵 · Nektropy

一个纯静态的个人博客。站长：熵（Nektropy）。

写文章只需要改 `content/` 里的文件，然后运行一条命令。页面由 `build.mjs` 生成到 `site/`，
所以 **`site/` 里的东西不要手改**（下次构建会被覆盖）。

```bash
node build.mjs                      # 生成 site/
node build.mjs --watch --serve      # 边写边看：http://localhost:8000
node build.mjs new "标题" 网址后缀    # 新建一篇文章
node build.mjs deploy               # 一键发布到 GitHub Pages
```

零依赖：不用 `npm install`，装了 Node 就能跑。

## 目录

```
blogmaker/
├── build.mjs        生成器 + 本地服务器 + 发布（零依赖，约 800 行）
├── deploy.cmd       Windows 双击即可发布
├── content/         你写的东西
│   ├── site.json      站点配置：名字、邮箱、首页文案、页脚、关于页侧栏
│   ├── about.md       关于页
│   ├── posts/*.md     文章（文件名就是网址）
│   └── images/        图片（可选）
├── theme/           站点的样子
│   ├── layout.html    外壳：页头、导航、页脚
│   ├── home.html      首页海报 + 片库
│   ├── post.html      文章页
│   ├── archive.html   归档页
│   ├── about.html     关于页
│   ├── feed.xml       RSS
│   ├── style.css      全部样式（明暗两套色值在顶部）
│   └── theme.js       换灯 + 复制代码
└── site/           生成结果（不要手改，也不提交）
```

想改内容 → `content/`；想改样子 → `theme/`。就这两个入口。

## 写一篇文章

```bash
node build.mjs new "我用 Rust 写了一周" rust-week
```

生成 `content/posts/rust-week.md`，**文件名就是网址**：`/posts/rust-week.html`。
不想用命令也行：复制一个现成的 `.md`，改名，格式一样。

开头的 `---` 之间是属性区：

```yaml
---
title: 标题                  # 必填
date: 2026-11-28            # 必填，决定排序和场次号
lead: 标题下面那段导语
summary: 首页列表和 RSS 里的摘要
tags: [折腾, Rust]          # 第一个标签显示成「类型」
env: macOS 15 / Node 22     # 首页票根上的「环境」，短一点
hero: 我用 Rust | 写了一周    # 可选：首页海报标题，| 表示换行
draft: true                 # 可选：加上就是草稿，不发布
record:                     # 可选：文末「放映记录」
  - 环境 | macOS 15 · Rust 1.83
  - 参考 | [Rust 官网](https://www.rust-lang.org/)
---
```

**这些是自动算的，不用填**：字数（中文字符 + 英文词）、阅读时长（300 字/分钟，有代码再加一分钟）、
场次号（`site.json` 的 `sceneBase` + 时间顺序，发新文章不会改动旧编号）、文末目录（自动取所有 `##`）。

### 正文写法

```markdown
## 小标题（会自动进目录）

普通段落。**粗体**、*着重号*、`行内代码`、[链接](https://example.com)。

- 无序列表
1. 有序列表
> 引用

| 表头 | 表头 |
| --- | --- |
| 内容 | 内容 |

```ts indexer.ts
const a = 1;   // 代码块：第一段是语言（ts/bash/sql/json），后面可跟文件名
```
```

图片放进 `content/images/`，正文里写 `![说明](../images/photo.jpg)`。

## 改站点信息

`content/site.json` 是纯文本 JSON，注意逗号和引号：

| 字段 | 作用 |
| --- | --- |
| `name` / `en` | 站名（中文 / 英文） |
| `title` / `description` | 首页的 `<title>` 和搜索摘要 |
| `email` | 页脚「写信」的地址 |
| `domain` | RSS 里的绝对地址，上线前换成你的域名 |
| `cname` | 可选：自定义域名，发布时会生成 `CNAME` 文件 |
| `sceneBase` | 场次号起点（现在最早的算第 24 场） |
| `heroSub` | 首页那段自我介绍，可以写 `<kbd>D</kbd>` 这类 HTML |
| `now` / `nowAside` | 「现在在折腾」那一行 |
| `footer` | 四个页面各自的页脚 |
| `aboutSide` | 关于页右侧几块（正在学 / 最近在读 / 联系） |

## 改主题

明暗两套颜色在 `theme/style.css` 顶部，只改这两组变量就够：

```css
:root{ /* 夜场 */             --bg:#12100F; --ink:#F2E7D5; --accent:#DFA64C; }
[data-theme="light"]{ /* 日场 */ --bg:#EFE7DA; --ink:#1A1214; --accent:#7A2A2E; }
```

**默认跟随系统**：第一次访问读系统的深浅色设置；点过右上角「日场／夜场」之后才记住你的选择。
快捷键 <kbd>D</kbd>。想永远跟随系统不记忆，删掉 `theme/theme.js` 里 `apply()` 中的 `localStorage.setItem` 一行。

模板语法只有四种：`{{变量}}`、`{{{原样输出}}}`、`{{#each 数组}}…{{/each}}`、`{{#if 值}}…{{/if}}`。
改导航或页脚文字就动 `theme/layout.html`。

## 发布到 GitHub Pages

仓库已经接好了：`origin` 指向 <https://github.com/Nektropy/Nblog>，
Pages 也已开启（源分支 `gh-pages`）。日常只需要一条命令：

```bash
node build.mjs deploy      # 或者双击 deploy.cmd
```

约半分钟后，线上是这个地址：**<https://nektropy.github.io/Nblog/>**

脚本会：构建 → 把 `site/` 拷到临时目录 → 建一个只含生成结果的分支 → 推到远端 →
清理临时目录。主仓库的历史不会被发布产物污染（`site/` 已写进 `.gitignore`）。

想连别的仓库或换分支：

```bash
node build.mjs deploy --repo https://github.com/你/仓库.git   # 临时指定仓库
node build.mjs deploy --branch pages                        # 换分支名
node build.mjs deploy --message "写了新文章"                  # 提交说明
```

### 从头接一个新仓库（备查）

1. 在 GitHub 新建空仓库（不要勾选 README）；
2. `git remote add origin https://github.com/你的用户名/仓库名.git`
3. `node build.mjs deploy`
4. 仓库 **Settings → Pages**，Source 选「Deploy from a branch」，
   分支 `gh-pages`，目录 `/ (root)`，保存。

用的是你本机的 Git 凭据。如果要求登录，密码那一栏填
[Personal Access Token](https://github.com/settings/tokens)（勾 `repo` 权限），不是账号密码。

也可以用任何静态托管（Cloudflare Pages / Netlify / 对象存储）：发布目录选 `site/` 即可。

## 小提示

- **字数时长**是按正文实算的，觉得不准可以在属性区手动写 `words: 1800`、`minutes: 8`。
- **草稿**（`draft: true`）不会被构建，也不会影响场次编号。
- 用记事本改文件带上了 BOM 也能读，不会报错。
- 想清空重来：删掉 `site/`，再运行 `node build.mjs`。
