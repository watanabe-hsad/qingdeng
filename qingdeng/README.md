# 青灯（Qingdeng）· 全栈题库与知识 Wiki

本目录为 **青灯** 的完整前后端开源代码（Bun + `bun:sqlite` WAL + React 19 + Tailwind CSS v4 + Ant Design 5）。返回仓库总览请看 [`../README.md`](../README.md)。

> 想直接体验 **五科 19,296 题 + 216 套计时卷 + 7 本精校背记手册 + 103 张重绘高清图 + 1.9 GB 完整数学图库** 的作者自建线上私服（`https://qingdeng.hsad.xyz`），直接联系 **QQ `2951318190`** 开号。

---

## 核心模块

- **题库浏览（`BankPage`）**：多科目知识树、题型/来源/年份/掌握度多维筛选，毫秒级本地检索。
- **专精刷题（`PracticeWorkspace` + `StylusCanvas`）**：分屏作答、有效作答自动停表（看解析/切页/空格暂停不计入）、Apple Pencil / 鼠标压感点阵演草纸、自动按题存笔迹、加长画布与手稿归档。
- **套卷模考（`PapersPage` + `PaperBackfillModal`）**：整卷倒计时、答题卡、草稿恢复、交卷判分、纸笔作答后手动回录成绩。
- **考场印刷（`PrintStudio`）**：套卷、错题或整本背记手册直出干净的黑白 A4 排版，浏览器打印即可存无水印 PDF。
- **间隔复习（`server/srs.ts` + `server/adaptive.ts`）**：FSRS-5 记忆调度（`stability / difficulty / reps / lapses`）+ 知识点掌握度聚合 + 10/20/30/45 分钟三种策略限时冲刺。
- **背记手册（`HandbookPage`）**：支持挖空默写、手工修订、新建卡片、关联错题与整本导出。
- **英语精读与生词本（`server/english-dict.ts` + `VocabStudio`）**：离线词典点词查义、短语搭配识别与 FSRS 闪卡抽背。
- **多账号与权限（`server/routes/admin.ts` + `SettingsPage`）**：Argon2id 口令哈希、HttpOnly Cookie 会话、防爆破限流、按账号开关 408 科目。

---

## 本地启动

前置：[Bun](https://bun.sh) ≥ 1.2。

```bash
# 安装依赖（后端零运行时依赖，仅开发期类型包；前端在 web/ 下）
bun install
bun install --cwd web

# 开发模式（后端 :4090 + Vite :5173）
bun run dev

# 生产构建并单进程启动（默认 http://127.0.0.1:4090）
bun run build
bun run start

# 全量类型检查（后端 + 前端）
bun run typecheck
```

### 零配置接管同仓数学题库

当未挂载外部 `bank/` 时，`server/config.ts` 会自动探测同仓 `../daguan-math/data/` 并加载 **11,507 道** 考研数学题；若同级存在 `../daguan-math/assets/`，配图请求 `/math-data/assets/<sha256>` 也会自动回落到该目录。

---

## 环境变量

复制 `.env.example` 为 `.env` 按需调整：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 监听地址 |
| `PORT` | `4090` | 监听端口 |
| `DATA_DIR` | `./data` | SQLite 运行库（`app.db`）与覆盖层目录（`curated/`） |
| `QINGDENG_ROOT` | `./bank` | 只读题库根目录（放置自备多科底库与静态图） |
| `MATH_DATA` | 自动探测 | 数学题库目录；依次尝试 `$QINGDENG_ROOT/math-data` 与 `../daguan-math/data` |
| `REQUIRE_AUTH` | `false` | `false` 免登录直进默认管理员；生产公网部署务必设为 `true` |
| `ADMIN_USER` | `admin` | 首次建库时创建的初始管理员用户名 |
| `ADMIN_PASSWORD` | 随机 16 位 hex | 初始管理员密码；`REQUIRE_AUTH=true` 且未设置时启动日志会打印一次随机密码 |

---

## 自备题库与覆盖层接入

所有题库目录均为可选，缺哪个科目就只展示已挂载的科目，启动不报错：

```text
qingdeng/
├── bank/                         # 只读底库（已被 .gitignore 忽略）
│   ├── data/
│   │   ├── 953-questions.json    # 专业课题库
│   │   ├── papers.json           # 专业课套卷目录
│   │   ├── crypto.json           # 密码学专项库
│   │   ├── english.json          # 英语真题（可配 en-zh.json / en-keys.json / en-dict.json）
│   │   ├── math-papers.json      # 数学套卷索引
│   │   └── quiz.db               # 408 SQLite 题库
│   ├── math-data/                # 数学分片（manifest.json / categories.json / shards/*.json / assets/）
│   └── static/                   # 静态配图与 HTML 题面（953-img/、exam-img/、english-img/ 等）
└── data/
    ├── app.db                    # 自动初始化，保存用户、FSRS 状态、演草笔迹与模考记录
    ├── handbook-data.js          # 可选基础背记手册模块（export const handbookBooks = [...]）
    └── curated/                  # 离线精修覆盖层与政治/手册 JSON
        ├── questions_<track>_*.json   # 按题号覆盖题干/答案/解析，或 {"hide": true} 隐藏坏题
        ├── handbook_*.json            # 手册内容与覆盖层
        └── en_collocations.json       # 英语搭配词库
```

### 覆盖层校验与线上同步

```bash
# 校验 data/curated/*.json（JSON 语法、LaTeX 定界符成对、选项规范、各科缺陷审计）
bun scripts/validate-curated.ts

# 增量同步覆盖层到生产目录（只同步 curated/ 与 handbook-data.js，绝不触碰 app.db）
bun scripts/sync-curated-content.ts --target /opt/qingdeng-v2 --dry-run

# 在线热备生产 SQLite（基于 Python sqlite3 online backup API，支持 WAL 模式）
APP_ROOT=/opt/qingdeng-v2 BACKUP_DIR=/var/backups/qingdeng-v2 bash scripts/backup-v2.sh
```

---

## 生产部署参考（systemd）

1. 服务器安装 Bun，同步代码与前端构建产物 `web/dist/`，设置 `REQUIRE_AUTH=true` 与强密码。
2. 反代（Nginx / Caddy）将 HTTPS 流量反代至 `http://127.0.0.1:4090`；健康检查接口为 `GET /readyz`。
3. 配合 `systemd` `ProtectSystem=strict` + `ReadWritePaths=/opt/qingdeng-v2/data` + `ReadOnlyPaths=/opt/qingdeng-v2/bank` 隔离写权限，并给 `scripts/backup-v2.sh` 配每日 cron 定时热备。
