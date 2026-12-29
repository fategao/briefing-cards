# 班级群待办手机卡片 PWA 与 Obsidian 双向同步实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为现有 4 群 QQ 定时简报增加手机桌面卡片 PWA（GitHub Pages 纯静态外壳）与基于私有 Gitee 孤立分支 `cards-data` 的免冲突双向同步闭环，实现手机翻卡浏览近期必做并勾选回写电脑 Obsidian `班级群简报.md`。

**Architecture:** PC 端零依赖 Python 3.9 同步器 `sync_cards.py` 负责解析与原子回写 `班级群简报.md`（使用 Obsidian 原生隐藏注释 `%% cid:<8-hex> %%` 稳定追踪每条待办），通过 Gitee API v5 直连 `ghostwfdaefd/wiki` 的孤立分支 `cards-data` 仅写 `feed.json`、只读 `phone-checks.json`；手机端 Vite + React + TypeScript PWA 托管于公开仓库 `fategao/briefing-cards`（GitHub Pages），仅在本地 `localStorage` 存 Gitee PAT 并只写 `phone-checks.json`，双方以 UTC 时间戳做 LWW 收敛，物理隔离零 Git 合并冲突。

**Tech Stack:** Python 3.9.10 stdlib (`urllib`, `json`, `hashlib`, `re`, `base64`, `unittest`) · Vite 6 + React 19 + TypeScript 5 + Vitest · PWA (`manifest.webmanifest` + Service Worker) · Gitee REST API v5 · GitHub Actions + GitHub Pages · Windows Task Scheduler (`powershell` + `pythonw.exe`).

**Spec:** [2026-12-29-briefing-cards-design.md](file:///C:/Users/18013/.gemini/antigravity/brain/a62b2369-bc82-4d59-b2e9-9e6ccb477266/2026-12-29-briefing-cards-design.md)

## Global Constraints

- **Python 版本下限**：PC 默认 `python` 为 `D:\Python3.9.10\python.exe`（`pythonw` 为 `D:\Python3.9.10\pythonw.exe`），`sync_cards.py` 必须 100% 兼容 Python 3.9 且仅使用标准库，零第三方 pip 依赖。
- **磁盘布局**：新建前端项目放在 D 盘 `D:\task\briefing-cards\`；PC 同步脚本与私有配置放在现有 sidecar 目录 `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\`。
- **隐私与密钥零泄露**：公开仓库 `fategao/briefing-cards` 及其构建产物中严禁出现真实班级群内容、个人敏感信息或 Gitee PAT；`sync_cards.py` 的标准输出、错误输出和日志文件严禁打印 Token。
- **知识库安全边界**：严禁在 `D:\wiki` 执行手工 `git commit` 或触碰 `llm-wiki` 远端分支；回写 `D:\wiki\40-学业与求职\毕业与课程\班级群简报.md` 必须通过临时文件 + `os.replace` 原子写盘，且无变更时绝不写盘、不调远端 PUT。
- **Gitee API v5 硬规范**：鉴权统一 `Authorization: Bearer <token>`；新建用 `POST`、更新用 `PUT`（必带最新 `sha`）；内容须 UTF-8 → Base64；前端 `GET` 仅允许发送 `Authorization`/`Content-Type` 头，防缓存使用 `fetch(url, { cache: "no-store" })` + `&_t=<ts>`（严禁发 `Cache-Control` 自定义头以免 CORS 预检失败）。
- **远端协议**：Gitee 孤立分支初始化走已验证可用的 SSH（`git@gitee.com:ghostwfdaefd/wiki.git`）；GitHub 推送走 HTTPS（`https://github.com/fategao/briefing-cards.git`）。
- **非阻塞原则**：定时任务中 `sync_cards.py` 网络失败不得阻断主简报写入或 `--commit-cursor`。

## Review Focus

1. **Windows 换行符与手写内容保真**：`班级群简报.md` 含 `\r\n` 换行、frontmatter、多级缩进要点、手写批注和已勾 `[x]` 时，补 `%% cid:... %%` 或切换复选框绝不可破坏其他行、编码或行尾风格。（由 Task 1 测试钉死）
2. **重复标题、改写标题与缺失 `cid` 回退**：AI 合并通知微调标题（保留 `%% cid:... %%`）时必须沿用原 ID；两条同名待办不得碰撞同一 ID；`cid` 被手动删掉时按规范化标题从状态表找回。（由 Task 1 & Task 2 测试钉死）
3. **手机端连点 / 勾选后 3 秒撤销 / `sha` 冲突与断网队列**：快速连续勾选 A → 撤销 A → 勾选 B，以及 Gitee 返回 HTTP 409/400 或离线断网时，队列必须合并最新意图、重拉 `sha` 重试并离线持久化不丢勾选。（由 Task 3 测试钉死）
4. **中文与 Emoji UTF-8 Base64 编解码及 CORS 请求头约束**：标题/要点含中文、「」、Emoji（如 `⚠️`、`🔗`）时前端 Base64 编解码必须无损；发往 Gitee API 的请求头只能包含 `Authorization` 与 `Content-Type`。（由 Task 3 测试钉死）
5. **PC 端首次运行（404）、断网失败、进程锁冲突与 Token 脱敏**：远端文件尚未创建（404）、网络超时、另一同步进程持有锁或 API 返回错误体时，`sync_cards.py` 必须安全退出/跳过、不损坏本地 `.md`，且任意日志与报错均不含 PAT 明文。（由 Task 2 测试钉死）

---

### Task 1: PC 端 Markdown 解析器、稳定 `cid` 管理与原子回写器

**Files:**
- Create: `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py`
- Test: `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\test_sync_cards.py`

**Interfaces:**
- Consumes: `D:\wiki\40-学业与求职\毕业与课程\班级群简报.md` 现有 Markdown 格式
- Produces:
  - `normalize_title(raw: str) -> str`
  - `extract_deadline_iso(text: str) -> Optional[str]`
  - `classify_high_risk(title: str, points: List[str], warning_texts: List[str]) -> Tuple[bool, List[str]]`
  - `parse_briefing_markdown(content: str, title_to_id: Optional[Dict[str, str]] = None) -> ParsedBriefing`
    - `ParsedBriefing` dataclass 含：`briefing_updated_text: str`, `source_groups: str`, `sync_summary: str`, `warnings: List[Dict[str, Any]]`, `items: List[ParsedItem]`, `line_ending: str`
    - `ParsedItem` dataclass 含：`id: str`, `has_explicit_cid: bool`, `line_index: int`, `title: str`, `normalized_title: str`, `section: str` (`"required" | "optional" | "expired"`), `done: bool`, `high_risk: bool`, `risk_tags: List[str]`, `deadline_text: str`, `deadline_iso: Optional[str]`, `points: List[str]`, `links: List[Dict[str, str]]`, `source: str`, `order: int`
  - `patch_briefing_markdown(content: str, parsed: ParsedBriefing, done_updates: Dict[str, bool], ensure_cids: bool = True) -> Tuple[str, bool]`
  - `atomic_write_text(path: Path, content: str) -> None`

- [ ] **Step 1: 编写覆盖真实简报格式与 Review Focus #1/#2 的失败测试**

在 `test_sync_cards.py` 中创建 `TestMarkdownParsingAndPatching(unittest.TestCase)`，包含以下断言测试：
- `test_parse_real_style_briefing_sections_warnings_and_fields`：构造含 YAML frontmatter、`> [!info] 同步说明`、`> [!WARNING] 毕业高危命中（...）`、`### 近期必做`（含单行 `**要点**`、多行嵌套 `**要点**`、`**截止/时间**` / `**节点**` / `**链接**` 与行内链接、`**来源**`）、`### 可选关注`、`## 已过节点` 的夹具文本；断言解析出 `warnings`、`required`/`optional`/`expired` 三组卡片、`deadline_iso`（如 `2026-12-29T18:00:00+08:00`）、去重 `links`、`high_risk=True` 及 `risk_tags`（如 `["毕业实习"]`）。
- `test_cid_collision_and_title_fallback`：断言两条标题相同的待办生成互不相同的 8 位十六进制 `id`；当某条目行尾已有 `%% cid:deadbeef %%` 但标题被改写时，仍保留 `id == "deadbeef"` 且解析出的 `title` 不含 `%% cid:... %%`；当 `%% cid:... %%` 被删除时，传入 `title_to_id` 可找回原 ID。
- `test_patch_preserves_crlf_frontmatter_annotations_and_noop_flag`：用 `\r\n` 换行且含手写批注的文本测试：仅勾选其中一条未完成项并补齐 `cid` 后，返回 `(new_text, True)`，新文本保持 `\r\n`、frontmatter 与其余所有行字节级不变；再次以相同状态调用 `patch_briefing_markdown` 返回 `(same_text, False)`。

- [ ] **Step 2: 运行测试确认失败**

Run: `python -m unittest C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\test_sync_cards.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'sync_cards'`)

- [ ] **Step 3: 在 `sync_cards.py` 实现 Markdown 解析、`cid` 分配与原子回写**

按上述 Interfaces 签名实现，固定规则：
- 标题行正则兼容 `- [ ] ` / `- [x] ` / `- [X] `，剥离首尾 `**` 与行尾 `%% cid:([0-9a-f]{8}) %%`。
- 时间字段兼容标签集：`截止`、`截止/时间`、`节点`、`时间方式`、`时间`、`时间地点`。
- `high_risk` 四大高危映射表：
  - `美育` → `美育缺口`
  - `创新创业` / `科研训练` → `科研训练`
  - `毕设` / `毕业设计` / `毕业实习` / `校友邦` / `第二课堂` → `毕设与实习`
  - `毕业资格` / `学分核查` / `毕业生信息` / `学信网` → `毕业核查`
- `atomic_write_text` 写同目录 `.tmp` 后 `os.replace`，使用 `newline=""` 严守原换行符。

- [ ] **Step 4: 运行单元测试确认全部通过**

Run: `python -m unittest C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\test_sync_cards.py -v`
Expected: OK (`Ran 3 tests`, 0 failures)

---

### Task 2: PC 端双向 LWW 合并、跨进程锁、Gitee API v5 客户端与 CLI

**Files:**
- Modify: `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py`
- Modify: `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\test_sync_cards.py`

**Interfaces:**
- Consumes: Task 1 的 `parse_briefing_markdown`、`patch_briefing_markdown`、`atomic_write_text`
- Produces:
  - `reconcile_states(parsed: ParsedBriefing, md_mtime_utc: str, local_state: Dict[str, Any], phone_checks: Dict[str, Any], now_utc: str) -> Tuple[Dict[str, bool], Dict[str, Any], Dict[str, str]]`（返回 `(done_updates_for_md, updated_local_state, card_state_updated_at)`）
  - `build_feed_payload(parsed: ParsedBriefing, card_state_updated_at: Dict[str, str], now_iso: str) -> Tuple[Dict[str, Any], str]`（返回 `(feed_dict, content_hash)`，其中 `content_hash` 排除易变 `generated_at` 以实现幂等去重）
  - `GiteeClient(owner: str, repo: str, branch: str, token: str, timeout: int = 15)`
    - `get_json_file(path: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]`（404 返回 `(None, None)`）
    - `put_json_file(path: str, data: Dict[str, Any], message: str, sha: Optional[str]) -> str`（`sha is None` 用 `POST`，否则用 `PUT`）
  - `ProcessFileLock(lock_path: Path, stale_seconds: int = 120)` 上下文管理器
  - `init_orphan_branch(ssh_url: str, branch: str) -> None`（使用 `tempfile.TemporaryDirectory()` 初始化孤立分支，绝不碰 `D:\wiki`）
  - `make_setup_hash(owner: str, repo: str, branch: str, token: str) -> str`（生成 Base64URL `#setup=` 片段）
  - CLI 入口 `main(argv: Optional[Sequence[str]] = None) -> int`：`--init-branch`、`--pull`、`--push`、`--sync`、`--status`、`--make-setup-hash`、`--quiet`、`--config <path>`

- [ ] **Step 1: 编写覆盖双向 LWW、幂等推送、Gitee POST/PUT、进程锁与 Review Focus #5 的失败测试**

在 `test_sync_cards.py` 中新增 `TestSyncEngineAndGiteeClient(unittest.TestCase)`：
- `test_reconcile_all_four_lww_cases`：分别验证 ① 本地未变+手机新勾选 → 回写 MD；② 本地 Obsidian 新勾选+手机未变 → 保留本地并推进 `state_updated_at`；③ 手机取消勾选 → 回写 `[ ]`；④ 双端同时改动 → 较新 UTC 时间戳胜出（含 `phone_ts >= md_mtime` 与 `phone_ts < md_mtime` 两种边界）。
- `test_push_noop_skips_gitee_put_when_payload_hash_unchanged`：连续两次 `--push` 无内容变化时，mock `GiteeClient.put_json_file` 仅被调用 1 次。
- `test_gitee_client_uses_post_for_create_put_for_update_and_redacts_token`：mock `urllib.request.urlopen` 验证 `Authorization: Bearer <token>` 请求头、无 `sha` 时发 `POST`、有 `sha` 时发 `PUT`、404 返回 `(None, None)`，且 HTTP 错误/异常消息中绝不泄露 `token` 明文。
- `test_process_lock_skips_active_and_recovers_stale_lock`：验证活跃锁触发跳过、超过 `stale_seconds` 的陈旧锁被回收。
- `test_init_orphan_branch_pushes_single_root_commit_to_local_bare_repo`：用 `git init --bare` 临时裸仓运行 `init_orphan_branch`，验证远端 `cards-data` 分支存在、仅 1 个无父提交且含 `feed.json` 与 `phone-checks.json`。

- [ ] **Step 2: 运行测试确认新用例失败**

Run: `python -m unittest C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\test_sync_cards.py -v`
Expected: FAIL (`AttributeError` / missing functions)

- [ ] **Step 3: 在 `sync_cards.py` 实现 LWW 合并、文件锁、Gitee API v5 客户端、孤立分支初始化与 CLI**

按 Interfaces 签名实现；关键约束：
- `redact_secret(text: str, token: str) -> str` 过滤所有异常与日志输出中的 `token`。
- 日志写入 `cache/sync_cards.log`（超过 200KB 自动截断保底）。
- `--sync` / `--pull` / `--push` 输出单行结构化 JSON 摘要（不含 Token），方便 `sidecar.json` 定时任务准确读取状态。
- 配置文件 `cards_config.json` 缺失或未填 `token` 时清晰报错退出（非零退出码），不改本地 `.md`。

- [ ] **Step 4: 运行全套 Python 单元测试确认通过，并在本地真实 `班级群简报.md` 上做只读解析冒烟校验**

Run: `python -m unittest C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\test_sync_cards.py -v`
Expected: OK (all tests pass, 0 failures)

Run: `python -c "import sys; sys.path.insert(0, r'C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing'); import sync_cards, pathlib; p = sync_cards.parse_briefing_markdown(pathlib.Path(r'D:\wiki\40-学业与求职\毕业与课程\班级群简报.md').read_text(encoding='utf-8')); print(len(p.warnings), len(p.items), [(i.section, i.done, i.high_risk, i.title[:16]) for i in p.items[:5]])"`
Expected: 退出码 0，正确输出当前真实简报的 `warnings` 数量与前 5 条待办解析结果（不修改任何文件）。

---

### Task 3: 手机卡片 PWA 项目脚手架、Gitee API 客户端与同步队列引擎

**Files:**
- Create: `D:\task\briefing-cards\package.json`
- Create: `D:\task\briefing-cards\tsconfig.json`
- Create: `D:\task\briefing-cards\vite.config.ts`
- Create: `D:\task\briefing-cards\index.html`
- Create: `D:\task\briefing-cards\.gitignore`
- Create: `D:\task\briefing-cards\.github\workflows\deploy.yml`
- Create: `D:\task\briefing-cards\public\manifest.webmanifest`
- Create: `D:\task\briefing-cards\public\sw.js`
- Create: `D:\task\briefing-cards\public\icon.svg`
- Create: `D:\task\briefing-cards\src\types.ts`
- Create: `D:\task\briefing-cards\src\lib\gitee.ts`
- Create: `D:\task\briefing-cards\src\lib\sync.ts`
- Test: `D:\task\briefing-cards\src\lib\sync.test.ts`
- Copy archival docs: `D:\task\briefing-cards\docs\superpowers\specs\2026-12-29-briefing-cards-design.md` & `D:\task\briefing-cards\docs\superpowers\plans\2026-12-29-briefing-cards-plan.md`

**Interfaces:**
- Consumes: Task 2 产出的 `feed.json` 与 `phone-checks.json` JSON Schema
- Produces:
  - `src/types.ts`: `GiteeConfig`, `BriefingCard`, `BriefingWarning`, `FeedDocument`, `PhoneCheckEntry`, `PhoneChecksDocument`, `MergedCard`, `CardTab` (`"required" | "optional" | "done"`)
  - `src/lib/gitee.ts`:
    - `encodeUtf8Base64(text: string): string` / `decodeUtf8Base64(b64: string): string`
    - `fetchGiteeJson<T>(cfg: GiteeConfig, path: string): Promise<{ data: T | null; sha: string | null }>`
    - `writeGiteeJson<T>(cfg: GiteeConfig, path: string, data: T, message: string, sha: string | null): Promise<string>`
    - `testGiteeConnection(cfg: GiteeConfig): Promise<{ ok: boolean; error?: string }>`
  - `src/lib/sync.ts`:
    - `mergeCardsWithChecks(feed: FeedDocument, phoneChecks: PhoneChecksDocument, pending: Record<string, PhoneCheckEntry>): MergedCard[]`
    - `sortCards(cards: MergedCard[]): MergedCard[]`（高危优先 → 有效截止时间升序 → `order` 升序）
    - `formatDeadlineBadge(deadlineIso: string | null, deadlineText: string, now?: Date): { label: string; tone: "urgent" | "soon" | "normal" | "overdue" }`
    - `pruneStaleChecks(checks: Record<string, PhoneCheckEntry>, activeIds: Set<string>, nowMs?: number, maxAgeDays?: number): Record<string, PhoneCheckEntry>`
    - `parseSetupHash(hash: string): Partial<GiteeConfig> | null`
    - `CheckSyncQueue` 类（300ms 防抖合并 + 串行执行 + HTTP 409/400 重拉 `sha` 重试 3 次 + 断网保留 `pending` 回调）

- [ ] **Step 1: 初始化 `D:\task\briefing-cards` 项目脚手架并安装依赖**

初始化 `git init -b main`，配置 `package.json`（scripts: `dev`, `build`, `typecheck`, `test`；deps: `react`, `react-dom`；devDeps: `vite`, `@vitejs/plugin-react`, `typescript`, `@types/react`, `@types/react-dom`, `vitest`）、`vite.config.ts`（`base: process.env.BASE_PATH || './'` 兼容 GitHub Pages 子路径与本地预览）、PWA `manifest.webmanifest`（`name: "近期待办"`, `display: "standalone"`）、`sw.js`（静态外壳缓存、Gitee API 始终网络直连不拦截缓存）、`icon.svg`、参考 `TopicAtlas` 的 `.github/workflows/deploy.yml`（默认 `BASE_PATH=/briefing-cards/`）。

Run: `cd D:\task\briefing-cards && npm install`
Expected: 退出码 0，`node_modules` 安装成功。

- [ ] **Step 2: 编写覆盖核心逻辑与 Review Focus #3/#4 的失败测试**

在 `src/lib/sync.test.ts` 中编写 Vitest 用例：
- `encodes and decodes UTF-8 Chinese and emoji without btoa errors`：往返编解码 `"⚠️ 完成「校友邦」认证 🔗 18:00"` 精确一致。
- `sends only CORS-safe headers and cache no-store to Gitee API`：mock `fetch` 校验 `GET` 使用 `cache: "no-store"`、URL 含 `&_t=`、headers 仅含 `Authorization`（无 `Cache-Control`/`Pragma`）；新建走 `POST`，带 `sha` 更新走 `PUT`。
- `merges feed, phone-checks, and pending overrides by UTC LWW and sorts high-risk + nearest deadline first`：验证手机更新覆盖旧 `feed`、PC 新勾选覆盖旧手机记录、待上传 `pending` 优先级最高，且排序严格满足 `high_risk` → 最近截止 → `order`。
- `coalesces rapid toggle -> undo -> next toggle and retries on 409 sha conflict`：连续 `enqueue("a", true)` → `enqueue("a", false)` → `enqueue("b", true)`，验证防抖后仅发 1 轮写入且最终写入 `a: false, b: true`；首次 PUT 返回 409 时自动重拉远端最新 `sha` 合并并重试成功；离线失败时保留在 `pending` 中不丢失。
- `prunes checks older than 90 days not in active feed and parses #setup hash`：验证 91 天前且已不在 `feed` 的记录被清理、活跃 ID 不被误删，`#setup=<base64url>` 正确解出 `owner/repo/branch/token`。

- [ ] **Step 3: 运行测试确认失败**

Run: `cd D:\task\briefing-cards && npm run test`
Expected: FAIL (`Cannot find module './gitee'` / `'./sync'`)

- [ ] **Step 4: 实现 `src/types.ts`、`src/lib/gitee.ts` 与 `src/lib/sync.ts`**

按 Interfaces 签名实现，严格遵守 Global Constraints 中的 Gitee API v5 CORS 与 UTF-8 Base64 规范。

- [ ] **Step 5: 运行 Vitest 与 TypeScript 类型检查并提交**

Run: `cd D:\task\briefing-cards && npm run typecheck && npm run test`
Expected: 退出码 0，所有测试 PASS。

```bash
git -C D:\task\briefing-cards add .
git -C D:\task\briefing-cards commit -m "feat: scaffold briefing-cards PWA and Gitee LWW sync engine"
```

---

### Task 4: 手机端卡片 PWA 界面（翻卡 + 清单 + 高危预警 + 首次配置）与实测渲染校验

**Files:**
- Create: `D:\task\briefing-cards\src\components\SetupView.tsx`
- Create: `D:\task\briefing-cards\src\components\WarningBanner.tsx`
- Create: `D:\task\briefing-cards\src\components\CardDeck.tsx`
- Create: `D:\task\briefing-cards\src\components\CardList.tsx`
- Create: `D:\task\briefing-cards\src\App.tsx`
- Create: `D:\task\briefing-cards\src\main.tsx`
- Create: `D:\task\briefing-cards\src\styles.css`
- Test: `D:\task\briefing-cards\src\lib\sync.test.ts`（补充 Tab 过滤辅助函数断言）

**Interfaces:**
- Consumes: Task 3 的 `src/types.ts`、`src/lib/gitee.ts`、`src/lib/sync.ts`
- Produces:
  - 完整移动端 PWA 交互界面（390px 竖屏优先，桌面居中 440px 预览壳）
  - 本地演示模式 `?demo=1`（仅在 URL 显式带 `?demo=1` 时使用内置合成假数据用于本地 UI 联调验证，绝不含真实个人数据，默认直连用户配置的 Gitee）

- [ ] **Step 1: 为卡片分组过滤辅助函数编写失败测试**

在 `src/lib/sync.test.ts` 新增 `filterCardsByTab(cards, tab)` 测试：
- `tab === "required"`：仅返回 `section === "required" && !done`；
- `tab === "optional"`：仅返回 `section === "optional" && !done`；
- `tab === "done"`：返回 `done === true || section === "expired"`（让 `## 已过节点` 不污染「近期必做」）。

- [ ] **Step 2: 运行测试确认失败**

Run: `cd D:\task\briefing-cards && npm run test`
Expected: FAIL (`filterCardsByTab is not a function`)

- [ ] **Step 3: 实现 `filterCardsByTab` 与全部移动端 PWA 组件与样式**

实现要点：
- **视觉语言**：清爽高对比度移动端卡片风（支持系统亮/暗色自适应、safe-area-inset 底部安全区、触控热区 ≥44px、无横向滚动条、中文清晰层级）。
- **`WarningBanner`**：顶部紧凑高危预警条，默认折叠显示条数，点按展开完整预警要点；无预警时不占空间。
- **`CardDeck`（默认）**：一屏专注当前卡片，显示高危徽章、截止倒计时胶囊、清晰标题、精炼要点列表、可点击外链胶囊（`target="_blank" rel="noopener noreferrer"`）、来源小字、底部通栏「✓ 标记已完成」按钮（在「已完成」Tab 下变为「↺ 恢复为未完成」）；支持横向触控滑动切换上/下一张与底部 `◀ 第 k / n 张 ▶` 按钮；全部清零时展示清爽空态页。
- **`CardList`**：一键切换的紧凑卡片流视图，每张卡支持勾选、展开全部要点与点链接。
- **`SetupView`**：预填 `ghostwfdaefd` / `wiki` / `cards-data`，仅需填 Gitee PAT 并测试连接；`App.tsx` 启动时若检测到 `#setup=...` 自动解析写入 `localStorage` 并立即 `window.history.replaceState(null, '', window.location.pathname + window.location.search)` 擦除 URL hash。
- **撤销与同步反馈**：勾选后 3 秒底部 Toast 提供「撤销」按钮；顶栏实时显示同步状态（`09:02 更新` / `同步中…` / `待同步 N 项`）。
- **`main.tsx`**：生产环境下注册 `./sw.js` Service Worker。

- [ ] **Step 4: 构建、静态检查与真实移动端视口渲染校验**

Run: `cd D:\task\briefing-cards && npm run typecheck && npm run test && npm run build`
Expected: 退出码 0，`dist/` 生成成功，且 grep `dist/` 确认零个人隐私/Token 泄漏。

使用本地静态预览 + 浏览器渲染检验 `?demo=1` 在移动端竖屏视口（390×844）下：无白屏、无控制台报错、翻卡/切清单/展开高危/勾选+撤销均正常工作。

- [ ] **Step 5: 提交前端 UI 代码**

```bash
git -C D:\task\briefing-cards add .
git -C D:\task\briefing-cards commit -m "feat: build mobile card deck & list PWA UI with undo and offline queue"
```

---

### Task 5: 接入现有定时任务 `sidecar.json` 与每 10 分钟零 LLM 后台同步脚本

**Files:**
- Modify: `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sidecar.json`
- Create: `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\install_sync_task.ps1`

**Interfaces:**
- Consumes: Task 2 的 `sync_cards.py` CLI（`--pull`、`--push`、`--sync`、`--quiet`）
- Produces:
  - 更新后的 `qq-group-539542810-briefing/sidecar.json`（含最小增量命令授权与非阻塞拉/推指令）
  - `install_sync_task.ps1`（支持 `-Install`、`-Uninstall`、`-Status`，使用 `D:\Python3.9.10\pythonw.exe` 注册 Windows 计划任务 `BriefingCardsSync`，每 10 分钟静默执行且睡眠唤醒补跑）

- [ ] **Step 1: 校验 `%% cid:... %%` 写入 `班级群简报.md` 副本后可通过 `D:\wiki\scripts\check_touched.py`**

用临时测试脚本复制一份当前 `班级群简报.md` 经 `patch_briefing_markdown(..., ensure_cids=True)` 处理，断言仍保持有效 frontmatter 且无语法破坏（不改动真实文件）。

- [ ] **Step 2: 增量更新 `sidecar.json`**

在 `agent_permissions.access_grants` 追加 3 条精准命令授权：
- `command(python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --pull)`
- `command(python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --push)`
- `command(python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --sync)`

在 `args` 提示词中精准插入：
- 合并更新 `班级群简报.md` 之前先运行 `sync_cards.py --pull`；
- 合并已有条目时保留行尾 `%% cid:... %%`；
- `check_touched.py` 与 `gen_index.py` 之后运行 `sync_cards.py --push`；
- `already_done_today` / `no_new_messages` 分支顺手运行 `sync_cards.py --sync`；
- 明确标注：`sync_cards.py` 报错时仅在汇报末尾告警，**不得阻断**主简报更新与 `--commit-cursor`。

- [ ] **Step 3: 编写 `install_sync_task.ps1` 并做语法检查**

实现 `-Install` / `-Uninstall` / `-Status` 三个幂等开关，注册 `BriefingCardsSync`（当前用户登录时触发 + 每 10 分钟重复，`-StartWhenAvailable`，执行 `D:\Python3.9.10\pythonw.exe` 传参 `sync_cards.py --sync --quiet`）。

- [ ] **Step 4: 验证 `sidecar.json` 合法性与 PowerShell 脚本解析无误**

Run: `python -c "import json, pathlib; d = json.loads(pathlib.Path(r'C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sidecar.json').read_text(encoding='utf-8')); print(d['display_name'], len(d['agent_permissions']['access_grants']))"`
Expected: 退出码 0，输出 `班级群与课程群增量简报（4群） 13`。

Run: `powershell -NoProfile -Command "[void][System.Management.Automation.Language.Parser]::ParseFile('C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\install_sync_task.ps1', [ref]$null, [ref]$errs); if ($errs.Count -gt 0) { $errs; exit 1 } else { 'PS_SYNTAX_OK' }"`
Expected: 退出码 0，输出 `PS_SYNTAX_OK`。

---

### Task 6: 端到端实机联调与一次性上线配置

**Files:**
- Create (local secret, never committed): `C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\cards_config.json`

**Interfaces:**
- Consumes: Task 1–5 全部产物 + 用户配合提供的一次性 Gitee PAT 与 GitHub 空仓 `fategao/briefing-cards`
- Produces: 可用的公网 PWA（`https://fategao.github.io/briefing-cards/`）、已初始化的 Gitee `cards-data` 分支、已激活的 Windows 10 分钟后台同步任务及实测通过的双向同步闭环

- [ ] **Step 1: 引导用户完成 2 项一次性准备（生成 Gitee PAT 写入本地 `cards_config.json`，并在 GitHub 创建公开空仓 `fategao/briefing-cards`）**

说明所需最小权限（Gitee 私人令牌仅勾 `projects`），提供 `cards_config.json` 模板让用户本地填入（无需在聊天粘贴明文令牌）。

- [ ] **Step 2: 初始化 Gitee 孤立分支并执行首次真实同步**

Run: `python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --init-branch`
Run: `python C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\sync_cards.py --sync`
Run: `python D:\wiki\scripts\check_touched.py D:\wiki\40-学业与求职\毕业与课程\班级群简报.md`
Expected: `cards-data` 分支初始化成功，真实待办推送到 `feed.json`，`check_touched.py` 零 FAIL，`D:\wiki` 工作区 `git branch` 仍停留在 `llm-wiki`。

- [ ] **Step 3: 推送前端到 GitHub 并验证 GitHub Pages 上线**

Run: `git -C D:\task\briefing-cards remote add origin https://github.com/fategao/briefing-cards.git && git -C D:\task\briefing-cards push -u origin main`
Expected: 推送成功，GitHub Actions `Deploy to GitHub Pages` 构建通过，`https://fategao.github.io/briefing-cards/` 返回 HTTP 200。

- [ ] **Step 4: 注册每 10 分钟后台同步任务并端到端核验双向回写**

Run: `powershell -ExecutionPolicy Bypass -File C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\install_sync_task.ps1 -Install`
Run: `powershell -ExecutionPolicy Bypass -File C:\Users\18013\.gemini\config\sidecars\qq-group-539542810-briefing\install_sync_task.ps1 -Status`
Expected: 任务 `BriefingCardsSync` 状态为 Ready，且用户在一加手机勾选某项测试待办后，执行 `sync_cards.py --sync`（或等待 10 分钟）确认 `班级群简报.md` 对应复选框准确变为 `- [x]`。
