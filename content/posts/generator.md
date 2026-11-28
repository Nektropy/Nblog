---
title: 三百行代码，一个博客
date: 2026-11-02
lead: 这个站就是它生成的。没有框架、没有插件、没有 `node_modules` 里的三百个包。四个函数，一条增量规则，大约三百行——包括注释和一行我特意留下的错误处理。
summary: 不装框架，不装插件。四个函数：读、解、渲、写，再加一条谁都能记住的增量规则。
tags: [项目, TypeScript]
env: Node 22 / macOS 15
hero: 三百行代码 | 一个博客
record:
  - 环境 | Node 22.9 · TypeScript 5.6 · markdown-it 14 · shiki 1.22
  - 代码量 | 312 行（含模板与 RSS 输出）
  - 仓库 | 还没整理好，整理完放到 GitHub
  - 参考 | [markdown-it](https://github.com/markdown-it/markdown-it) · [shiki](https://shiki.style/)
---

## 先说说为什么不装框架

我不是反对框架。上一版博客我用的是现成的生成器，问题在于我花在「配置它」上的时间，已经超过它替我做的事情。想加一个「含代码」的标记，得翻文档、翻类型定义、再改三处配置。

自己写的好处不是快，是**每一条行为都在我读得完的代码里**。一篇文章从文件到网页，需要的功能其实是：frontmatter、Markdown、代码高亮、文章列表、RSS。五件。三百行足够。

## 四个函数

整个构建就是一个循环：`读 → 解 → 渲 → 写`。目录里只有两个东西：`posts/*.md` 是内容，`templates/` 是模板。

```ts build.ts
const posts = await listPosts("posts");          // 读：扫目录，读文件
for (const raw of posts) {
  const post = parseFrontmatter(raw);        // 解：标题、日期、标签
  if (isFresh(post)) continue;             // 增量：见下一节

  const html = await render(post);             // 渲：markdown → html → 模板
  await writeOut(`dist/posts/${post.slug}.html`, html); // 写
}
```

Markdown 用的是 `markdown-it`，代码高亮交给 `shiki`。这两步可以老实交给别人做，因为它们不涉及「我的页面长什么样」—— 而页面长什么样，恰恰是我最不想被插件接管的部分。

模板没有用模板引擎，就是一个 `render(page, data)` 的函数，返回字符串。少一层语法，就少一种「为什么这里不生效」。

## 增量只有一条规则

朴素版：目标文件比源文件新，就跳过。它有个前提——**模板没变**。所以构建时把 `templates/` 的所有内容算一个哈希，连同每篇文章的 mtime 存进 `.cache.json`；哈希变了就全量重建。

```json cache.json
{
  "templateHash": "9f2c…",
  "posts": {
    "generator": { "mtime": 1762000000, "size": 18422 }
  }
}
```

这套东西放到 GitHub Actions 上没什么意义（每次都是全量，四秒），但在本地很有用：写一篇新文章，只重编那一篇，其余几篇原样不动。改一下 CSS 想看看效果，也不用等全部重跑。

## 我放弃的三件事

- **插件系统。**想加功能就直接改那三百行。插件系统的成本不在写，在于以后每个改动都要考虑它。
- **多语言。**我只有中文读者。真需要的时候，多目录加一个 `lang` 字段就够了。
- **本地热重载。**我试过自己写 WebSocket 推送，最后发现手动刷新更省心。

> 工具的价值不在它支持多少事，在于它出错的时候你还敢不敢改。

## 写完之后的收获

说实话，写这个站最大的收获不是这个站。是我终于知道，一个页面从硬盘上的一个文件，到你屏幕上的一行字，中间到底经过了哪几步。

这件事用框架也能学会，但要慢得多——因为框架会替你回答所有问题，而你不一定知道自己漏掉了什么问题。