---
title: SQLite 的 WAL 为什么快，什么时候不快
date: 2026-08-20
lead: 把 `journal_mode=WAL` 写进配置就完事，是很多人对 SQLite 的第一次误会。 WAL 换来的不是一个「更快」，是把**写入的等待**搬到了别处。
summary: 一次提交要不要等 fsync、checkpoint 什么时候卡住你、单写者模型的真实代价。
tags: [SQLite, 存储]
env: macOS 15 / M2
record:
  - 环境 | SQLite 3.46 · Node 22.9（better-sqlite3 11）· macOS 15.1 / M2
  - 数据 | 单表 100 万行、两个二级索引、每次插入 1 行
  - 参考 | [SQLite WAL 文档](https://sqlite.org/wal.html) · [PRAGMA 列表](https://sqlite.org/pragma.html)
---

## WAL 到底改了什么

传统回滚日志（DELETE 模式）在提交前，把原页面的旧值写进日志、刷盘，再改主库文件—— 读的人要等写的人放手。WAL 模式下，修改是**追加**到 `db-wal` 里的，主库文件保持不动，读的人继续读旧页面，写完再统一「检查点」合并回去。

于是读不被写阻塞，写也不被读阻塞。代价有两个：多了一个 `-wal` 和一个 `-shm` 文件，以及——**写者仍然只有一个**。

## synchronous 决定你丢什么

这是 WAL 最容易被误解的地方。`synchronous=NORMAL` 时，提交不再每次都 `fsync`，只在 checkpoint 时刷。

- 进程崩溃 → 不丢。数据已经在 WAL 文件里了。
- 断电 / 内核崩 → **最近一段已提交的事务可能丢**，但数据库不会损坏。
- `synchronous=FULL` → 每次提交都刷，最安全，也最慢。

所以「用 WAL 会丢数据」这句话只对一半：丢的是最近的提交，不是完整性。对做缓存的表、日志表，NORMAL 是划算的；对钱，别省这个 `fsync`。

## checkpoint：代价在这里

默认每 `1000` 页触发一次自动 checkpoint（`wal_autocheckpoint`）。问题在于：如果有读事务正持有一个旧快照，checkpoint 就**没法把 WAL 前段回收**。文件越涨越大，下一次 checkpoint 要搬的页越多，写入抖动越明显。

> 长事务是 WAL 的天敌：它不阻塞写，但它让空间永远收不回来。

我的做法是两件事：把所有读事务压在 `BEGIN` 后尽快结束；外加一条监控——`db-wal` 超过主库的 30% 就报警。

## 只有一个写者

并发写入不会变快，只会排队，第二个开始就可能拿到 `SQLITE_BUSY`。与其在 SQL 里重试，不如在应用层放一个写入队列：

```ts writer.ts
// 单写者 + BEGIN IMMEDIATE：避免读事务升级成写事务时的死锁
const db = new Database("app.db");
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("busy_timeout = 5000");

const queue: Task[] = [];
let running = false;

async function drain() {
  if (running) return;
  running = true;
  for (let t = queue.shift(); t; t = queue.shift()) {
    db.exec("BEGIN IMMEDIATE");   // 一开始就拿写锁
    try {
      t.run();
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      t.reject(err);
    }
  }
  running = false;
}
```

## 我机器上的一组数

单表、两个索引、100 万行数据、10 万次单行插入，M2 / SSD，Node 22。这组数字只说明量级，别当基准。

| 模式 | 吞吐 | WAL 大小 |
| --- | --- | --- |
| DELETE + FULL | 约 1,900 次/秒 | — |
| WAL + FULL | 约 9,400 次/秒 | 稳定 |
| WAL + NORMAL | 约 41,000 次/秒 | 涨到 60MB 后回落 |
| WAL + NORMAL（单写者队列） | 约 38,000 次/秒 | 稳定 |

最后一行是最有意思的：加了队列之后吞吐只掉 8%，但 `SQLITE_BUSY` 从每天几千次变成零。这个交换我很愿意做。

## 我会这么配

```sql
PRAGMA journal_mode = WAL;        -- 持久设置，写一次就够
PRAGMA synchronous = NORMAL;      -- 能接受断电丢最近几笔才这么写
PRAGMA busy_timeout = 5000;      -- 别在应用里 sleep 重试
PRAGMA wal_autocheckpoint = 1000; -- 默认值，长事务多的话调小
PRAGMA mmap_size = 268435456;   -- 256MB，只影响读
```

最后提醒一句：WAL 依赖共享内存，**放在网络盘上会出问题**。容器里挂载 SQLite 文件时，务必确认那是本地卷。