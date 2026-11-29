# 版权声明
本仓库所有代码、资源版权归作者 熵-nektropy 所有。
**仅允许浏览源码、学习参考**
未经作者书面许可，禁止复制、修改、部署、分发、二次发布，以及用于任何线上服务、商用或非商用场景。
Fork 不代表获得使用授权。


# 熵 · Nektropy

一个纯静态的个人博客-Nblog。站长：熵（Nektropy）。

写文章只需要改 `content/` 里的文件，然后运行一条命令。页面由 `build.mjs` 生成到 `site/`，
所以 **`site/` 里的东西不要手改**（下次构建会被覆盖）。

```bash
node build.mjs                      # 生成 site/
node build.mjs --watch --serve      # 边写边看：http://localhost:8000
node build.mjs deploy               # 一键发布到 GitHub Pages
```

零依赖：不用 `npm install`，装了 Node 就能跑。

## 目录

```
blogmaker/
├── build.mjs        生成器 + 本地服务器 + 发布（零依赖）
├── new-post.cmd     双击：新建一篇文章
├── deploy.cmd       双击：发布到线上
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

**双击 `new-post.cmd`**，只问一件事：

```
标题：我用 Rust 写了一周
```

然后生成 `content/posts/我用-Rust-写了一周.md`。**文件名就是网址**，标题直接变成链接：

```
https://nektropy.github.io/Nblog/posts/我用-Rust-写了一周.html
```

浏览器地址栏里会显示成 `%E6%88%91%E7%94%A8…` 这种编码，但能正常打开，复制粘贴也没问题。

想给某一篇换成英文网址（标题保持中文），第二个参数就行：

```bash
node build.mjs new "我用 Rust 写了一周" rust-week
```

不想用命令行也行：复制一个现成的 `.md` 改名，格式一样。

### 文件长这样

```yaml
---
title: 我用 Rust 写了一周
date: 2026-11-28 21:30
tags: [折腾, Rust]
---
```

`date` 带不带时间都行。**同一天发两篇时一定要带时间**，否则谁先谁后是随机的：

| 写法 | 排序 | 显示 |
| --- | --- | --- |
| `2026-11-28` | 当作当天 10:00 | `2026 · 11 · 28` |
| `2026-11-28 21:30` | 按 21:30 | `2026 · 11 · 28　21:30` |
| `2026-11-28T21:30` | 同上 | 同上 |

属性区只有三行（前两个必填）：

| 字段 | 说明 |
| --- | --- |
| `title` | 标题，文章页大标题 |
| `date` | `YYYY-MM-DD`，决定排序和场次号；同一天发多篇就带上时间：`2026-11-28 21:30` |
| `tags` | `[折腾, Rust]`，**第一个会显示成「类型」** |
| `draft` | 可选，写 `true` 就不发布 |
| `words` | 可选，手动指定字数 |

**这些会自动生成，不用写**：

| 自动的 | 怎么来的 |
| --- | --- |
| 摘要 | 正文第一段（首页列表 + RSS 都用它），超过 80 字自动截断 |
| 场次号 | 按时间顺序（先看日期，同一天看时间），「第 1 场」是站里最早的一篇 |
| 字数 | 数中文字符 + 英文词 |
| 本文目录 | 自动取所有 `##` 小标题 |
| 上下篇 / 共几场 / 归档 / 标签索引 / RSS | 全站一起重算 |

所以写文章时你只需要想**标题、日期、正文**。

### 正文写法

普通 Markdown：

```markdown
## 小标题（会自动进目录）

第一段。首页摘要会用它，所以第一段别写废话。

**粗体**、*着重号*（中文用字下小点，不是斜体）、`行内代码`、[链接](https://example.com)。

- 无序列表
1. 有序列表
> 引用

| 表头 | 表头 |
| --- | --- |
| 内容 | 内容 |

```ts indexer.ts
const a = 1;   // 代码块：第一段是语言，后面可跟文件名
```
```

**两个细节**：

- **换行**：正文里敲一次回车只是折行，不会变成换行（中文之间也不加空格）。
  想真的换行，在行尾留两个空格，或者写一个反斜杠 `\`。
- **链接**：站外链接自动新开标签页，站内链接照常在当前页跳转。

### 图片

放进 `content/images/`（可以建子目录），正文里这样写，**不用管你在哪个页面**：

```markdown
![说明文字](images/photo.jpg)
```

构建时会自动：

1. **压缩**：最长边压到 1600px，JPEG/WebP 质量 82，PNG 无损优化，去掉 EXIF 等信息；
2. **补路径前缀**：文章在 `/posts/` 下，自动变成 `../images/photo.jpg`；
3. **搬到** `site/images/`，跟着一起发布。

小于 40KB 的图、SVG、GIF 会原样复制（不折腾已经够小的文件，也不破坏动图）。

压缩只用你已经装了的工具，不引入 npm 包，优先级：
**Pillow（python） → ImageMagick（magick） → ffmpeg → 都没有就原样复制**（构建时会提示）。

**原图不会被改动**。压缩结果存在 `.cache/images/`，只有图片变了才重新压，
所以第二次构建几乎是瞬间完成。想强制重压就删掉 `.cache/`。

构建结束会告诉你省了多少：

```
✓ 构建完成：2 篇 → site/（首页 5.3KB…）
  图片：压缩 1 张，1.3MB → 422KB（省 68%）
```

想改尺寸或质量，在 `content/site.json` 里加两行：

```json
"imageMaxWidth": 1600,
"imageQuality": 82
```

图片会撑满正文宽度，暗色下有一圈细边。想加图注，就在图片下面另起一行写 *斜体*。
### 预览和发布

```bash
node build.mjs --watch --serve     # 改完自动重建，http://localhost:8000
node build.mjs deploy              # 或者双击 deploy.cmd，约 30 秒上线
```

发布前记得把源文件也提交（`git add -A && git commit -m "新文章" && git push`），
不然仓库里没有这篇，下次换电脑就找不回来了。

## 改站点信息

`content/site.json` 是纯文本 JSON，注意逗号和引号：

| 字段 | 作用 |
| --- | --- |
| `name` / `en` | 站名（中文 / 英文） |
| `title` / `description` | 首页的 `<title>` 和搜索摘要 |
| `email` | 页脚「写信」的地址 |
| `domain` | RSS 里的绝对地址 |
| `cname` | 可选：自定义域名，发布时生成 `CNAME` |
| `sceneBase` | 场次号偏移，现在是 0（第一篇就是第 1 场） |
| `emptyTitle` / `emptyNote` | 一篇文章都没有时，首页显示什么 |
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
Pages 也已开启（源分支 `gh-pages`）。日常只需：

```bash
node build.mjs deploy      # 或者双击 deploy.cmd
```

约半分钟后生效：**<https://nektropy.github.io/Nblog/>**

脚本会：构建 → 把 `site/` 拷到临时目录 → 建一个只含生成结果的分支 → 推到远端 →
清理临时目录。主仓库的历史不会被发布产物污染（`site/` 已写进 `.gitignore`）。

想连别的仓库或换分支：

```bash
node build.mjs deploy --repo https://github.com/你/仓库.git   # 临时指定仓库
node build.mjs deploy --branch pages                        # 换分支名
node build.mjs deploy --message "写了新文章"                  # 提交说明
```

用的是你本机的 Git 凭据。如果要求登录，密码那一栏填
[Personal Access Token](https://github.com/settings/tokens)（勾 `repo` 权限），不是账号密码。

也可以用任何静态托管（Cloudflare Pages / Netlify / 对象存储）：发布目录选 `site/` 即可。

## 小提示

- **一篇文章都没有也能构建**：首页会显示「第一场还在写」，不会报错。
- **草稿**（`draft: true`）不会被构建，也不会占场次号。
- 用记事本改文件带上了 BOM 也能读，不会报错。
- 想清空重来：删掉 `site/` 和 `.cache/`，再运行 `node build.mjs`。`site/` 是产物，`.cache/` 只是图片压缩缓存，删了会重新压一遍。
