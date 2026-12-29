---
title: 班级群待办手机卡片 PWA 与 Obsidian 双向同步设计
date: 2026-12-29
status: ready-for-approval
---

# 班级群待办手机卡片 PWA 与 Obsidian 双向同步设计

## 1. 背景与目标（Intent & Why）

现有 Antigravity 定时任务 `qq-group-539542810-briefing`（每天 `09:00` 与 `21:00` `Asia/Shanghai`）会自动抓取 4 个 QQ 群增量消息并更新电脑上的 `D:\wiki\40-学业与求职\毕业与课程\班级群简报.md`。当前存在两个核心痛点：

1. **查看门槛高**：简报只保存在电脑本地 Obsidian 中，不主动开电脑和 Obsidian 就看不到，容易错过当天紧急节点。
2. **信息杂乱**：长 Markdown 文档内，顶部毕业高危预警与下方条目重复，已勾选 `[x]` 与未完成 `[ ]` 混排，长段要点、链接与来源挤在一起，难以一眼抓出当前真正要做的事。

**用户目标**：
- 每次定时任务跑完，自动将最新近期待办同步到手机（哪怕电脑没开 Obsidian）。
- 在手机（OnePlus Ace 2）桌面固定一个独立图标，随时点开以**卡片形式**翻阅最近需要做的事。
- 在手机上勾选「已完成」（或取消勾选），自动反向同步回电脑 Obsidian 的 `班级群简报.md`（切换对应 `- [ ]` / `- [x]`）。

---

## 2. 范围边界（Goals / Non-Goals / Anti-Goals）

### Goals（本期目标）
- **单源聚焦**：本期仅抽取 `D:\wiki\40-学业与求职\毕业与课程\班级群简报.md` 中的待办与顶部毕业高危提醒（`> [!WARNING]`、`### 近期必做`、`### 可选关注`、`## 已过节点`）。
- **零冲突双向同步**：PC 端定时任务与手机 PWA 通过现有私有 Gitee 仓库的独立孤立分支 `cards-data` 交换数据；PC 勾选与手机勾选双向收敛。
- **独立桌面卡片体验**：移动端优先 PWA，支持默认**翻卡模式**（左右滑翻阅未完成「近期必做」）与一键切换**清单模式**，支持高危置顶、直达链接、乐观勾选与 3 秒撤销。
- **不依赖 Obsidian 常开**：PC 端通过本地 Python 脚本直连 Gitee API 推拉数据，无需等待或触发 `obsidian-git`。
- **低延迟回写**：除 `09:00 / 21:00` 简报定时任务外，PC 开机时每 10 分钟执行一次零 LLM 消耗的轻量同步，将手机新勾选回写至 `班级群简报.md`。

### Non-Goals（本期不做）
- 暂不解析或回写 `2027届毕业全流程与个人核查清单.md`（预留扩展接口，后续可按需接入）。
- 不做多用户账号体系、云端数据库或自建后端服务器。
- 不在手机端支持新建/编辑待办正文（手机端仅负责浏览、筛选、点击链接与勾选/取消勾选完成状态）。
- 暂不新增移动端原生 App（APK）构建链，也不强绑自定义子域名（先用 GitHub Pages 默认 URL，后续可随时挂 `cards.topicatlas.tech`）。

### Anti-Goals（绝对不能踩的雷）
- **绝不向公网仓库/前端代码泄露任何私人信息或 Token**（班级群通知、姓名、学号、链接、Gitee PAT 均严禁进入 GitHub 仓库或打包产物）。
- **绝不制造 `obsidian-git` 合并冲突**：手机端与 `sync_cards.py` 绝不通过 Git 写入 `llm-wiki` 分支，严禁在 `D:\wiki` 执行手工 `git commit`。
- **绝不破坏用户手写内容与已完成状态**：回写 `班级群简报.md` 时仅精准修改对应待办行的 `[ ]` / `[x]`（及首次补齐的隐藏锚点），完整保留 frontmatter、手写批注、缩进、链接与空行结构。
- **绝不引入无变化空写**：本地文件与远端状态均无变更时，不写磁盘也不调 Gitee PUT API，避免刷爆提交历史或触发无意义的 `obsidian-git` 备份。

---

## 3. 已核实的运行环境与约束

| 维度 | 核实事实 | 对设计的约束 |
|---|---|---|
| 电脑环境 | Windows，Python 3.9 / 3.11 / 3.12，Node.js v24.13.0；C 盘偏紧优先用 D 盘 | 新前端项目放在 `D:\task\briefing-cards`；轻量同步脚本放在现有 sidecar 目录 |
| 局域网 | Wi-Fi `9999 2` 开启 AP 隔离 | 禁止纯局域网直连方案，必须走公网中转 |
| 手机环境 | OnePlus Ace 2（Android），常开代理 | GitHub Pages + PWA「添加到主屏幕」可直接顺畅访问与安装 |
| 现有知识库 | `D:\wiki`，`obsidian-git` 每 5 分钟自动提交推送到 Gitee 私有库 `ghostwfdaefd/wiki`（分支 `llm-wiki`） | 数据中转复用同一私有 Gitee 库的**独立孤立分支 `cards-data`**，物理隔离零冲突 |
| Gitee API | 实测 `ghostwfdaefd/wiki` 未鉴权返回 `404`（私有）；Gitee API v5 返回 `Access-Control-Allow-Origin: *` 并放行 `GET/PUT/OPTIONS` + `authorization,content-type` | 浏览器 PWA 可直接通过 HTTPS + PAT 调用 Gitee API v5 读写 `cards-data` 分支 |
| 公网托管 | 已有 GitHub 账号 `fategao` 与 TopicAtlas 同款 GitHub Actions → GitHub Pages 流水线 | 新建公开静态仓库 `fategao/briefing-cards`，部署到 `https://fategao.github.io/briefing-cards/` |

---

## 4. 方案对比与选型（Approaches）

我们评估了 3 个可行方案：

1. **方案 A（已选定）：自研手机卡片 PWA（GitHub Pages）+ 复用现有私有 Gitee 仓库独立分支做免冲突双向同步**
   - 优点：卡片交互完全贴合需求；复用现有私有 Gitee 零后端成本、国内直连稳；物理分文件分分支杜绝 Git 冲突。
   - 权衡：首次需配置一次 Gitee 私人令牌（PC 与手机各填一次）；手机勾选回写 PC Obsidian 依赖电脑开机时的定期同步（≤10 分钟）。
2. **方案 B：自研卡片 PWA + 自建云端中转（Cloudflare Workers + KV / 自有服务器）**
   - 优点：读写延迟最低、不产生 Git 文件提交、扩展推送/多视图最灵活。
   - 权衡：需额外维护云账号与后端服务，且免费海外 Serverless 依赖代理或自有域名。
3. **方案 C：接入现成待办 App（滴答清单 / 飞书）+ 双向同步脚本**
   - 优点：零前端与托管维护，自带原生推送与桌面小组件。
   - 权衡：界面受限于第三方 App，无法定制“卡片翻阅 + 毕业高危雷达”，受平台 API 限制。

用户已确认采用 **方案 A**，并确定先从 `班级群简报.md` 闭环落地。

---

## 5. 系统架构与数据流

```mermaid
flowchart LR
    subgraph PC["Windows 电脑"]
        Cron["定时任务 09:00 / 21:00\nqq-group-539542810-briefing"]
        BgSync["轻量定时同步 (每10分钟)\nWindows Scheduled Task (无LLM)"]
        SyncPy["sync_cards.py\n解析 / 双向合并 / Gitee API"]
        Md["D:\\wiki\\...\\班级群简报.md\n(Obsidian 实时可见)"]
        LocalState["cards_sync_state.json\ncards_config.json (含PAT)"]
        Cron -->|"更新前 --pull / 更新后 --push"| SyncPy
        BgSync -->|"--sync"| SyncPy
        SyncPy <--> Md
        SyncPy <--> LocalState
    end

    subgraph Gitee["Gitee 私有库 ghostwfdaefd/wiki"]
        LLMBranch["分支 llm-wiki\n(仅 obsidian-git 使用)"]
        DataBranch["孤立分支 cards-data\n• feed.json (仅PC写)\n• phone-checks.json (仅手机写)"]
    end

    subgraph GH["GitHub Pages (公开纯静态外壳)"]
        PWAHost["https://fategao.github.io/briefing-cards/\n(零私人数据 / 零密钥)"]
    end

    subgraph Phone["OnePlus Ace 2 手机"]
        PWA["桌面独立图标 PWA\nlocalStorage 存 PAT + 离线队列"]
    end

    SyncPy <-->|"HTTPS Gitee API v5"| DataBranch
    PWAHost -->|"加载静态外壳 + SW 离线缓存"| PWA
    PWA -->|"GET feed.json + phone-checks.json\nPUT phone-checks.json"| DataBranch
```

---

## 6. 数据契约与双向同步协议

### 6.1 分支与单写者隔离 + Gitee API v5 接口契约
在 `ghostwfdaefd/wiki` 上通过临时目录 `git init` + `git push git@gitee.com:ghostwfdaefd/wiki.git HEAD:refs/heads/cards-data` 一次性创建真正的孤立分支 `cards-data`（无公共祖先、绝不触碰 `D:\wiki` 工作区，与 `llm-wiki` 完全隔离），仅存放 2 个 JSON 文件：

- **`feed.json`（PC 唯一写者）**：由 `sync_cards.py` 从 `班级群简报.md` 生成并推送。
- **`phone-checks.json`（手机唯一写者）**：由手机 PWA 在用户勾选/取消勾选时写入；PC 端只读不写。

**Gitee API v5 调用硬规范（已实测与查证）**：
- **鉴权头**：统一使用 `Authorization: Bearer <token>`（不拼 URL query，避免令牌泄露）。
- **方法区分**：读取用 `GET .../contents/{path}?ref=cards-data&_t=<ts>`；**新建文件用 `POST`**；**更新已存在文件用 `PUT` 且必传最新 `sha`**；文件内容须经 **UTF-8 → Base64** 编码（前端用 `TextEncoder`/`TextDecoder`，禁止直接 `btoa/atob` 导致中文乱码）。
- **CORS 与防缓存**：实测 Gitee API 仅放行请求头 `content-type,authorization`，因此前端禁止附带 `Cache-Control`/`Pragma` 自定义头（否则触发预检失败），统一通过 `fetch(url, { cache: "no-store" })` + `&_t=<timestamp>` 防旧缓存。

### 6.2 稳定卡片 ID（`cid`）策略（我的工程决策）
为防止 AI 后续合并同一事项时微调标题导致 ID 漂移，采用 **Obsidian 原生隐藏注释锚点** + **标题回退匹配**：

- 每条待办标题行末尾带 `%% cid:<8位十六进制> %%`，例如：
  `- [ ] **完成「校友邦」学籍认证并预约毕业实习平台线上培训** %% cid:3a8f12c0 %%`
- **视觉影响**：`%% ... %%` 是 Obsidian 原生注释语法，在阅读视图与实时预览（Live Preview）中均自动隐藏，不破坏阅读排版，且 `check_touched.py` / `gen_index.py` 完全兼容。
- **自动补齐**：若某条待办（例如旧条目、AI 新增条目或用户手写条目）尚未带 `%% cid:... %%`，`sync_cards.py` 首次扫描时按 `sha1(规范化标题)[:8]` 自动生成并追加锚点（若哈希碰撞则追加序号重算）。
- **容错回退**：若锚点意外被删，则按规范化标题匹配本地 `cards_sync_state.json` 中历史 ID 并重新补回。
- **提示词协同**：在 `sidecar.json` 的提示词中追加一条指令：合并更新已有待办条目时，**保留行尾已有的 `%% cid:... %%` 标记**。

### 6.3 `feed.json` Schema
```json
{
  "schema_version": 1,
  "generated_at": "2026-12-29T09:05:00+08:00",
  "briefing_updated_text": "2026-12-29 09:02",
  "briefing_meta": {
    "source_groups": "班级群 539542810、作业消息群 714146842、NLP课程群 1103379316、美育选课加课群 1121708607",
    "sync_summary": "已同步四群增量消息共 16 条及 2 张图片"
  },
  "warnings": [
    {
      "title": "毕业高危命中（2026-12-29，美育加课口径更新 + 今日校友邦实习培训）",
      "items": [
        "命中 ① 美育 1.0 学分缺口（最紧急）：...",
        "命中 ③ 毕业实习（2 学分必修）今日培训：..."
      ]
    }
  ],
  "cards": [
    {
      "id": "3a8f12c0",
      "title": "完成「校友邦」学籍认证并预约毕业实习平台线上培训",
      "section": "required",
      "done": false,
      "state_updated_at": "2026-12-29T01:05:00Z",
      "high_risk": true,
      "risk_tags": ["毕业实习"],
      "deadline_text": "2026-12-29（今天周二）18:00 线上直播培训",
      "deadline_iso": "2026-12-29T18:00:00+08:00",
      "points": [
        "下学期毕业实习（2 学分）确定使用「校友邦实习实践管理平台」",
        "所有学生必须先在小程序完成学籍认证，再点击「宣讲会」预约培训"
      ],
      "links": [
        { "label": "成果名称疑问登记表（WPS 云文档）", "url": "https://www.kdocs.cn/l/cah2e5VHUCcN" }
      ],
      "source": "23电41人工智能/539542810 · 朱怡 · 12-28 10:24 / 14:01",
      "order": 1
    }
  ]
}
```
- `section` 枚举：`"required"`（`### 近期必做`）、`"optional"`（`### 可选关注`）、`"expired"`（`## 已过节点`）。
- **Markdown 解析兼容规则**：解析器须同时支持单行 `**要点**：...` 与多行嵌套 `**要点**：\n    - ...`；兼容所有已知时间字段标签（`**截止**` / `**截止/时间**` / `**节点**` / `**时间方式**` / `**时间**` / `**时间地点**`）；合并提取 `**链接**` 字段及 `**要点**` 内的行内 Markdown 链接。
- `high_risk` 判定规则（我的工程决策）：命中四大毕业高危关键词（`美育` / `创新创业` / `科研训练` / `毕设` / `毕业设计` / `毕业实习` / `校友邦` / `第二课堂` / `毕业资格` / `学分核查` / `毕业生信息` / `学信网`）或与顶部 `> [!WARNING]` 提及事项重合，自动标 `high_risk: true` 并打对应 `risk_tags`。
- `deadline_iso`：正则提取首个 `YYYY-MM-DD`（可选 `HH:MM`），供手机端计算「今天 / 明天 / X 天内 / 已过」倒计时标签。

### 6.4 `phone-checks.json` Schema
```json
{
  "schema_version": 1,
  "updated_at": "2026-12-29T02:30:12Z",
  "checks": {
    "3a8f12c0": {
      "done": true,
      "updated_at": "2026-12-29T02:30:12Z"
    }
  }
}
```
- 所有同步比较时间戳统一使用 **ISO-8601 UTC（`Z` 结尾）**，避免跨时区或夏令时解析偏差。

### 6.5 双向合并算法（无丢状态、无死循环）
PC 端维护本地状态文件 `cards_sync_state.json`，按 `card_id` 记录：
`{ "last_md_done": bool, "last_md_change_at": utc_iso, "last_applied_phone_at": utc_iso }`。

每次 `sync_cards.py` 执行 `--pull` 或 `--sync` 时：
1. 读取本地 `班级群简报.md`（并获取文件 `mtime` 转 UTC），解析当前全部待办条目及其 `md_done`。
2. 调 Gitee API GET `cards-data/phone-checks.json`（若 404 视为空对象 `{}`）。
3. 对每个 `card_id` 分类决策：
   - **本地未变、手机有更新**（`md_done == last_md_done` 且 `phone_ts > last_applied_phone_at`）：将 `phone_done` 写回 `班级群简报.md`，更新 `last_md_done = phone_done`、`last_md_change_at = phone_ts`、`last_applied_phone_at = phone_ts`。
   - **本地刚在 Obsidian 手改、手机无更新**（`md_done != last_md_done` 且 `phone_ts <= last_applied_phone_at`）：以本地为准，更新 `last_md_done = md_done`、`last_md_change_at = max(md_mtime, now_utc)`。
   - **双端同时改过**（`md_done != last_md_done` 且 `phone_ts > last_applied_phone_at`）：**Last-Write-Wins**，比较 `phone_ts` 与 `md_mtime`：若 `phone_ts >= md_mtime` 采用手机状态并回写 MD，否则保留本地状态并推进 `last_applied_phone_at = phone_ts`（防下次重复覆盖）。
   - **首次纳管新卡片**（不在 `cards_sync_state.json` 中）：记录当前 `md_done` 与初始时间戳；若 `phone-checks.json` 恰好已有该 ID 且更新，则同样按 LWW 处理。
4. 仅当至少 1 行复选框或 `cid` 锚点发生变化时，原子写回 `班级群简报.md`（保留原行尾格式与 UTF-8 无 BOM 编码）。
5. 执行 `--push` 或 `--sync` 后半段：生成 `feed.json` 内容（不含易变字段比较内容摘要，或记录 `last_pushed_payload_hash`），**仅当卡片数据或同步摘要实际变化时**才调 Gitee API PUT 更新 `cards-data/feed.json`（传入最新 `sha`）。

**手机端最终显示状态合并规则**：
对每张卡片 `card`，查找 `phone_checks[card.id]`：
- 若存在且 `phone_checks[card.id].updated_at > card.state_updated_at`，以手机记录的 `done` 为准；
- 否则以 `feed.json` 中 `card.done` 为准。

---

## 7. 手机端卡片 PWA 设计

### 7.1 界面线框草图（竖屏 390px）

```text
┌────────────────────────────────────┐
│  今日待办               09:02 ↻  ⚙ │  <- 顶部状态栏 + 手动刷新 + 设置
├────────────────────────────────────┤
│ [!] 毕业高危命中 · 3 条提醒    展开 ▾│  <- 仅当有 WARNING 时出现，默认紧凑折叠
├────────────────────────────────────┤
│ [近期必做 3]  可选 1  已完成 12  ☷ │  <- 分组切换 + 右侧 翻卡/清单 模式切换
├────────────────────────────────────┤
│                                    │
│  ┌──────────────────────────────┐  │
│  │ ● 毕业实习高危    今天 18:00  │  │  <- 风险/截止胶囊标签
│  │                              │  │
│  │ 完成「校友邦」学籍认证并预约   │  │  <- 醒目标题
│  │ 毕业实习平台线上培训          │  │
│  │                              │  │
│  │ • 下学期毕业实习确定用校友邦   │  │  <- 精炼要点（最多展开全部）
│  │ • 必须先在小程序完成学籍认证   │  │
│  │ • 再预约江苏师范大学学生培训   │  │
│  │                              │  │
│  │ [🔗 成果疑问登记表 ↗]         │  │  <- 可点击直达外链胶囊
│  │                              │  │
│  │ 23电41人工智能 · 朱怡 · 12-28 │  │  <- 来源小字
│  │ ──────────────────────────── │  │
│  │     [  ✓  标记已完成  ]       │  │  <- 拇指友好底部主按钮
│  └──────────────────────────────┘  │
│         ◀   第 1 / 3 张   ▶        │  <- 左右滑动或点按翻卡
└────────────────────────────────────┘
```

### 7.2 核心交互设计（我的工程决策，可调整）
- **默认视图**：直接进入 **「近期必做（未完成）」+ 翻卡模式**，按「高危优先 → 截止越近越前 → 原文顺序」排序，一开屏就直奔最急的那件事；若近期必做全部清零，显示清爽的「近期必做已清空」空态页。`## 已过节点` 归入「已完成/归档」分组，不干扰「近期必做」。
- **翻卡交互**：支持原生触控左右滑动切换卡片 + 底部左右箭头辅助；点击「✓ 标记已完成」后乐观移出当前卡组，底部弹出 3 秒「已标记完成 · 撤销」Toast，防误触。
- **清单模式**：点顶部切换按钮一键切到紧凑纵向卡片列表，方便一次总览全部事项。
- **高危预警条**：将 `班级群简报.md` 顶部的 `> [!WARNING]` 折叠为顶部一行醒目提示条，点击展开看完整预警，既不漏高危又不占满首屏。
- **离线容错与防并发队列**：
  - 最近一次拉取的 `feed.json` 与 `phone-checks.json` 缓存于 `localStorage`，弱网/切后台秒开可见。
  - 手机端写 `phone-checks.json` 使用**串行队列 + 300ms 防抖合并**：先 GET 最新 `sha` 与远端内容合并后再 PUT（若 404 则用 POST 创建）；若遇到 HTTP 409/400 `sha` 冲突自动重拉重试最多 3 次；若断网失败则保留在 `pendingChecks` 队列并在顶栏提示「待同步 N 项」，联网或点刷新自动补传；同时自动清理超过 90 天且已不在 `feed.json` 中的陈旧记录，防止文件无限膨胀。
- **首次配置体验**：
  - 首次打开（本地无配置）展示极简连接表单：Gitee 仓库默认预填 `ghostwfdaefd/wiki`、分支 `cards-data`，用户只需粘贴一次 **Gitee 私人访问令牌（PAT）** 并点「测试并保存」。
  - 同时支持**一键配置导入**（通过 URL `#setup=<base64>` 片段或粘贴一段由 PC 脚本生成的配置 JSON，注意 hash 片段 `#...` 不会发给任何服务器，读完立即从地址栏清除并写入 `localStorage`）。
- **PWA 安装支持**：提供标准 `manifest.webmanifest`（`display: "standalone"`、中文应用名「近期待办」、自适应图标）与 Service Worker（缓存静态外壳资源，API 请求始终走网络优先）。

---

## 8. 电脑端自动化与定时同步集成

### 8.1 本地文件布局
- **前端项目（新仓库，放 D 盘）**：`D:\task\briefing-cards\`
  - Vite + React（或原生极简 TS/Vite，参考 `TopicAtlas` 的轻快风格与 GitHub Actions `deploy.yml`）
  - `.github/workflows/deploy.yml` 自动构建并部署至 GitHub Pages（`https://fategao.github.io/briefing-cards/`）
- **同步脚本与本地私有配置（放现有 sidecar 目录）**：`C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\`
  - `sync_cards.py`：零第三方依赖（仅用 Python 标准库 `urllib` / `json` / `hashlib` / `re` / `base64`），带跨进程文件锁（`cache/sync_cards.lock` + 过期锁回收，防止定时简报与 10 分钟后台同步并发写盘）与原子写盘（临时文件 + `os.replace`），支持：
    - `--init-branch`：一次性在远端 Gitee 通过临时目录 `git init` + `git push` 创建 `cards-data` 孤立分支并初始化空文件（绝不碰 `D:\wiki` 工作区）
    - `--pull`：仅拉取 `phone-checks.json` 并合并回 `班级群简报.md`
    - `--push`：解析 `班级群简报.md` 并在有变化时推送 `feed.json`
    - `--sync`：先 `--pull` 再 `--push`（幂等，无变化不写盘、不调 PUT）
    - `--status`：只读诊断连通性与待同步状态（不打印 Token）
  - `cards_config.json`（本机私有，不入任何 Git）：存 `owner`、`repo`、`branch`、`token`、`markdown_path`。
  - `cards_sync_state.json`（本机私有）：存各 `cid` 的本地最后同步状态与 `last_pushed_payload_hash`。
  - `test_sync_cards.py`：完整单元测试（解析真实 `班级群简报.md` 结构、保留手写批注、双向 LWW 合并、无变更幂等、冲突回退）。

### 8.2 接入现有定时任务 `qq-group-539542810-briefing`
在 `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sidecar.json` 中做最小增量调整：
1. `agent_permissions.access_grants` 新增精准命令授权：
   - `command(python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --pull)`
   - `command(python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --push)`
   - `command(python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --sync)`
2. 提示词调整：
   - 在读取并合并更新 `班级群简报.md` **之前**执行 `sync_cards.py --pull`（确保手机端刚勾选的 `[x]` 先落盘，不被覆盖）。
   - 合并更新已有条目时，要求保留行尾 `%% cid:... %%` 标记。
   - 在 `check_touched.py` / `gen_index.py` 校验通过**之后**执行 `sync_cards.py --push`（立即可推送最新卡片给手机，不依赖 Obsidian 是否打开）。
   - 若当日 `already_done_today` 或 `no_new_messages`，也顺手执行一次 `sync_cards.py --sync` 确保勾选状态保持一致。
   - 若 `sync_cards.py` 因网络异常失败，**不得阻断**主简报落盘与 `--commit-cursor`，只需在简报汇报末尾附一行告警即可。

### 8.3 PC 端 10 分钟轻量后台回写（零 LLM 消耗）
注册一个 Windows 计划任务 `BriefingCardsSync`：
- **触发**：用户登录时启动 + 每 10 分钟重复一次（电脑休眠唤醒后自动补跑）。
- **动作**：使用 `pythonw.exe`（无黑框弹窗）执行 `sync_cards.py --sync --quiet`。
- **日志**：仅在报错或发生实际变更时追加一行到 `cache/sync_cards.log`（自动截断防膨胀，严禁记录 Token）。
- **效果**：你在手机上勾选「已完成」后，只要电脑开机，10 分钟内就会自动变成 `班级群简报.md` 里的 `- [x]`，Obsidian 实时刷新并由 `obsidian-git` 归档。

---

## 9. 安全、隐私与一次性上线步骤

### 安全与隐私保障
- **GitHub 公开仓库 `fategao/briefing-cards`**：只含前端静态代码与示例 Mock 数据（仅本地开发测试用，构建产物默认不含任何真实通知或凭据）。
- **Token 作用域最小化**：Gitee PAT 仅勾选 `projects` 读写权限；PC 端仅存本地 `cards_config.json`，手机端仅存本机浏览器 `localStorage`。
- **编码与脱敏**：`sync_cards.py` 从不向终端输出 Token；`班级群简报.md` 本身已遵循脱敏规则。

### 用户仅需配合的 3 步一次性配置（实现阶段由我逐步引导）
1. 在 Gitee 后台生成一个私人访问令牌（勾选 `projects`），填入本地 `cards_config.json`（我提供交互/脚本验证，不在聊天留明文也可由你直接粘进文件）。
2. 在 GitHub（`fategao` 账号下）新建公开空仓库 `briefing-cards` 并推送代码，自动触发 GitHub Actions 发布到 `https://fategao.github.io/briefing-cards/`。
3. 一加手机打开该网址，填入一次 Gitee 令牌验证拉卡，点浏览器菜单「添加到主屏幕」即完成。

---

## 10. 留给实现者（Builder）的自主决策空间

以下细节留给实现阶段自主决定，无需反问：
- 前端具体框架选型（Vite + React/TypeScript 或极简 Vanilla TypeScript + Vite）与视觉样式微调（保持高对比度、移动端拇指热区 ≥44px、支持暗色/亮色自适应）。
- Service Worker 缓存策略实现细节与图标 SVG/PNG 生成方式。
- `sync_cards.py` 内部模块拆分、`deadline_iso` 正则覆盖集与单元测试用例构造。
- Windows 计划任务注册脚本的幂等安装/卸载封装。
