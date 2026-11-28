---
title: 给一个 20 万行的仓库做代码搜索
date: 2026-10-18
lead: 读别人的代码，最烦的是「点不动」：看到一个函数名，不知道它在哪定义、被谁调用。编辑器能跳转，但我想在浏览器里也能点。于是我试着用 tree-sitter 自己解析了一遍源码—— 仓库不算大，坑一个没少。
summary: 文件监听上限、符号归一化、缓存失效，以及最后为什么没上 Lucene。
tags: [折腾, 工具链]
env: macOS 15 / Node 22
record:
  - 环境 | macOS 15.1 · Node 22.9 · tree-sitter 0.22 · SQLite 3.46（FTS5）
  - 被测仓库 | 一个开源的 TypeScript 项目，约 20 万行（不含测试）
  - 仓库 | 还在整理，暂时没公开
  - 参考 | [tree-sitter 文档](https://tree-sitter.github.io/tree-sitter/) · [gitignore 规范](https://git-scm.com/docs/gitignore) · [SQLite FTS5](https://sqlite.org/fts5.html)
---

## 为什么不用编辑器的索引

不是嫌编辑器慢，是因为我想要的东西不在编辑器里：一个能在网页上点开、 能发给同学一起看、能在手机上翻的小工具。

方案很朴素：**用 tree-sitter 把源文件解析成语法树，抽出符号和引用，再拼一份倒排表。**全文搜索交给 SQLite 的 FTS5，符号结构自己存。选 SQLite 是因为它只是一个文件，不用装服务、不用连数据库，整个索引可以和一个 HTML 一起扔到任何地方。

## 七个坑

### 一、文件监听会撞上内核上限

一开始我想做「实时索引」：文件一改就重解析。macOS 上 kqueue 的 watcher 有配额，仓库大一点就报 `EMFILE`。换成 fsevents 原生接口后，问题从「不够用」变成「太吵」——一次 `git checkout` 能吐出几万条事件。

最后我放弃了实时：改成启动时全量扫一遍（92 秒），之后按目录懒加载。这是我这次学到的最实用的一条——**不做实时，能省掉一半的坑**。

| 方案 | 代价 | 适合 |
| --- | --- | --- |
| fs.watch | 平台差异大，事件重复 | 小目录 |
| chokidar | 每个文件一个 watcher，易撞配额 | 几千个文件 |
| fsevents 原生 | 只给目录，需要自己算差异 | 十万级以上 |
| 轮询 mtime | CPU 白烧，延迟高 | 网络盘、容器 |

### 二、node_modules 不是「一个目录」

pnpm 的 `.pnpm` 目录里全是符号链接，按名字排除 `node_modules` 根本挡不住—— 遍历器顺着链接又走回去了。改成先 `realpath` 再按真实路径去重，并且只索引项目自己的源码。这一步把文件数从 61 万降到了 2.4 万。

### 三、gitignore 不是通配符

我一开始自己写了十几行来「排除被忽略的文件」，然后在 `!keep.ts` 上翻车：父目录被忽略时，子文件的取反不生效，`**` 和 `*` 的语义也不一样。这件事已经有正确答案，直接用 `ignore` 包，别自己写。

### 四、符号不能只用「名字 + 文件」当主键

同一个文件里可以有同名的局部变量、导入别名和默认导出；跨文件又有 re-export 的链条。最后主键是三元组：`(名字, 声明文件, 声明范围)`，引用则带上所在的语法节点区间。重复声明不再互相覆盖，代价是表大了 40%。

### 五、并行不是越多越快

开八个 worker，每个都缓存语法树，很快内存就到 4.7GB，风扇开始响。语法树是这几百兆里最贵的东西，所以每个文件处理完就 `tree.delete()`，只把结果带走；并发上限也压到 4。

```ts indexer.ts
import { availableParallelism } from "node:os";
import Parser from "tree-sitter";
import TypeScript from "tree-sitter-typescript";

// 语法树很贵，并发数压到 4，剩下的交给队列
const LIMIT = Math.min(4, Math.max(1, availableParallelism() - 1));

export async function indexFiles(files: string[], onResult: (r: Result) => void) {
  const queue = [...files];

  await Promise.all(
    Array.from({ length: LIMIT }, async () => {
      const parser = new Parser();
      parser.setLanguage(TypeScript.typescript);

      for (let file = queue.shift(); file; file = queue.shift()) {
        const source = await readFile(file, "utf8");
        const tree = parser.parse(source);
        onResult(collectSymbols(file, tree)); // 只带走结果
        tree.delete();                        // 不留在内存里
      }
    })
  );
}
```

### 六、只按 mtime 判失效会漏

`git checkout` 会把文件时间改回过去，mtime 看起来「没变」，于是索引里留着旧内容。现在用 `(mtime, size, inode)` 三元组，三者任一变化就重解析；inode 在有些环境里不稳定，那一路就退回内容哈希，只对三元组可疑的文件算 `blake3`。

### 七、Windows 的路径大小写

这个问题是我把代码发给一个用 Windows 的同学之后才发现的。 Windows 上路径比较不区分大小写，但它会*保留*你写的大小写。结果就是 `C:\Repo` 和 `c:\repo` 被当成两个键，同一份文件在索引里出现两次。键要保留原始写法（用来显示），比较时统一折叠。

```ts path-key.ts
import path from "node:path";

// 键保留原始大小写，只把「比较用」的那份折叠掉
const fold = (p: string) =>
  process.platform === "win32" ? p.toLowerCase() : p;

export function makeKey(file: string) {
  const abs = path.resolve(file);   // 先解掉符号链接再存
  return { key: abs, folded: fold(abs) };
}
```

## 最后为什么没上 Lucene

我花了周末两天试 Lucene 的 Node 绑定：全文确实快，但我要的是「符号 → 定义 → 引用」这种带结构的关系，而且希望改一个文件只重算它和它的直接依赖。最后自己写了一张很小的倒排表和一张关系表，全文交给 SQLite 的 FTS5。

> 结论谈不上漂亮：一个不到三千行的索引器，加上两个文件格式，换来的是「点一下就跳过去」。它不完美，但它清楚，而且每一行我都读过。

## 代价清单

- 首次全量索引 92 秒（一台 16GB 的笔记本），增量平均 45 毫秒。
- 索引体积 48MB，大约是源码的 4.2 倍——符号区间和引用占了大部分。
- 每个项目要维护一份 tsconfig 的解析路径，写错的症状是「符号莫名消失」。
- 绕过 git 直接改文件时，索引会延迟到下一次重建。

如果再来一次，我会先做第七个坑（路径归一化）再写解析器。前六个坑里有一半的症状，其实都是「同一个文件被当成了两个」。