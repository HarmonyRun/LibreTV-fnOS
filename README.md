# LibreTV 飞牛 OS 原生应用（内置 STRM 自动化引擎）

> **项目仓库**：<https://github.com/HarmonyRun/LibreTV-fnOS>  
> **安装包下载**：<https://github.com/HarmonyRun/LibreTV-fnOS/releases>（Release 附件 `libretv-1.0.16.fpk`）  
> 本项目基于开源项目 [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV)（AGPL-3.0）二次开发，
> 上游 fork：<https://github.com/HarmonyRun/LibreTV>。

把开源 [LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV) 封装为飞牛 OS（fnOS）原生
FPK 应用，并在**同一进程**内内置「全自动 STRM 引擎」：

- 在 LibreTV 里搜片 → 详情页点「加入媒体库」→ 后台自动生成 `.strm` 文本文件；
- 飞牛影视把该目录当普通媒体库扫描，**海报墙**立即出现影片；
- 播放时飞牛影视返回 **302 重定向**，客户端直连源站，**NAS 本地只占 KB 级文本**、几乎不耗流量；
- 自动追更：源站新增剧集时，下次同步自动补写新集 STRM；空资源目录自动回收（1.0.9 新增）；
- **采集源自动修复（1.0.15）**：采集源连接异常时自动探测并发现可用源、写回配置，把已入库条目原地重建到新源（文件名/进度保留）；设置页可开关/手动检测/预览；
- **用户自加源保护（1.0.16）**：用户自己「添加 API」的源不再被自动替换——订阅同步不吸收同 URL 的手动源，换源迁移按条目归属跳过手加源，预置源照常自动修复；
- **换源迁移（1.0.13）**：采集源被替换/被墙后，已入库条目自动按当前源找回同名剧集并**原地重写 STRM**（文件名不变、影视进度保留），后续追更改走新源；
- **尊重手动删除（1.0.12）**：在飞牛影视里把整部剧删掉后，同步不再把它当“误删”补写回来；
- **条目管理（1.0.12）**：设置页「媒体库」新增已入库条目列表与逐条「移除」（删目录 + 清索引 + 刷新影视）；
- 自愈看护：应用异常退出（崩溃/OOM）后 watchdog 自动重启，正常停止不复活（1.0.10 新增）；
- 应用商店送审准备：8091 复用 LibreTV 登录会话鉴权 + 商店版默认关闭 OTA（1.0.11）；
- **媒体库匹配修复（1.0.12）**：新版影视 `mediadb/list` 不再返回目录字段时自动用旧端点补齐，定向扫描恢复可用；
- 每 6 小时自动增量同步（URL 变化自动覆写、新增集数自动补齐、失效条目清理、孤儿文件清扫），并自动调用
  飞牛影视 API 触发**定向扫描**（密钥内置，用户只需填媒体账号密码）。

> 已在 fnOS 1.2.0800 / 飞牛影视 0.9.8-1 实机安装并验证：启动、API、STRM 生成（电影 + 46 集剧集）、
> 增量同步、孤儿清理、重启保留、影视自动识别、**应用内影视兼容代理播放**均通过。
> 说明：影视 0.9.8 原生不支持 HLS 的 STRM 直连，1.0.2 起通过应用内「影视库」代理播放解决（见第九节）。
> 详细证据见 [docs/FINAL-VERIFY.md](docs/FINAL-VERIFY.md)。
> **部署与使用指南（含各步骤截图）**：[Markdown](docs/DEPLOY-GUIDE.md) · [Word](docs/LibreTV-fnOS-部署与使用指南-v1.0.9.docx) · [PDF](docs/LibreTV-fnOS-部署与使用指南-v1.0.9.pdf)
> **应用商店上架研究与提交清单**：[docs/APP-STORE-SUBMISSION.md](docs/APP-STORE-SUBMISSION.md)
> **隐私说明**：[docs/PRIVACY.md](docs/PRIVACY.md)

## 📖 图文操作指南（含 19 张实机截图）

| 格式 | 链接 | 说明 |
|---|---|---|
| 在线阅读 | [docs/DEPLOY-GUIDE.md](docs/DEPLOY-GUIDE.md) | 13 个章节，GitHub 直接渲染图片 |
| PDF | [LibreTV-fnOS-部署与使用指南-v1.0.9.pdf](docs/LibreTV-fnOS-部署与使用指南-v1.0.9.pdf) | 28 页 A4，适合打印/分享 |
| Word | [LibreTV-fnOS-部署与使用指南-v1.0.9.docx](docs/LibreTV-fnOS-部署与使用指南-v1.0.9.docx) | 可编辑版本 |
| 截图目录 | [docs/images/deploy-guide](docs/images/deploy-guide) | 19 张原图 |

内容覆盖：fnOS 应用中心安装 → 授权目录 → LibreTV 登录/媒体库配置 → 飞牛影视添加媒体库 →
搜索并加入媒体库 → LAN/公网/中继播放 → 自动追更与空目录回收 → OTA 更新 → MCP 接入 → 排障。

> 截图来自真实运行环境；MCP Token、媒体账号已脱敏，示例 IP `192.168.3.83` 请替换为你的 NAS 地址。


---

## 一、三步配置（用户侧）

### 第 1 步：安装应用（并授权目录）

1. 从 [Releases](https://github.com/HarmonyRun/LibreTV-fnOS/releases) 下载 `libretv-1.0.11.fpk`，打开 **应用中心 → 手动安装** 选择该文件；
2. 安装位置选择 **/vol2**（与 STRM 目录同一存储空间）；
3. 安装向导填写：
   - **STRM 文件根目录**：默认 `/vol2/1000/liberTV/strmdata`（建议保留）。
     请先在「文件管理」中创建这个普通文件夹，再复制绝对路径粘贴；**不要**填
     `/vol2/@appdata/...`、`/var/apps/...` 等应用内部目录——飞牛影视无法选择这些路径。
   - **LibreTV 访问密码**：默认 `libretv`，登录 Web 时使用。
4. 安装完成后，进入 **应用中心 → LibreTV 影视库 → 应用设置 → 授权目录**，
   把第 3 步的 STRM 目录添加为 **读写**（飞牛权限模型要求；应用自身无权自行授权）。
5. 在应用中心启动应用，打开 `http://<NAS-IP>:8090`，用密码登录。

### 第 2 步：在 LibreTV 里「加入媒体库」

1. 搜索想看的电影/剧集 → 点开详情；
2. 点右上角 **「加入媒体库」**，出现「已加入，稍后出现在影视库中」即可，无需等待；
   - 电影 → `电影名 (年份)/电影名 (年份).strm`；
   - 剧集 → `剧集名 (年份)/剧集名 - S01E01.strm` …整季。
     剧名里已写明季号时（如「庆余年第二季」「问心2」）一季一目录，不再多套一层 `Season NN`；
     剧名不含季号时保留 `Season NN`（如 `庆余年 (2019)/Season 01/`）。

### 第 3 步：飞牛影视添加媒体库（只需一次）

1. **飞牛影视 → 设置 → 媒体库 → 添加**；
2. 目录选择第 1 步的 STRM 根目录（电影、剧集可分别建库指向同一目录，或建混合库）；
3. 保存并扫描一次。之后引擎新增/变更内容会自动触发定向扫描（见第 4 节）。

完成。以后在 LibreTV 点「加入媒体库」的影片会自动出现在海报墙。

---

## 二、自动刷新飞牛影视（可选，推荐）

STRM 生成后，引擎会调用飞牛影视 API 对**发生变化的目录**做定向扫描。设置路径：
**LibreTV → 设置 → 媒体库 → 飞牛影视自动刷新**。

| 字段 | 说明 |
|---|---|
| 启用 | 打开开关（安装时默认已启用） |
| base_url | `http://127.0.0.1:5666`（默认，无需修改） |
| 用户名 / 密码 | **你的飞牛 OS 登录账号密码**（用于换取影视 API token，只需填一次） |
| secret_string / api_key | 已内置（来自影视前端全局常量），**无需手填**；仅作高级覆盖项 |
| 媒体库名称 | 留空 = 自动匹配路径包含 STRM 根目录的媒体库（可同时匹配电影/剧集库） |

- 填写账号密码后，引擎会自动登录 → 获取 token → 用内置密钥签名 → 调
  `POST /v/api/v1/mediadb/scan/<guid> {"dir_list":[...]}`（实测 `code=0`）。
- **1.0.12 起匹配可靠**：影视 0.9.8+ 的 `mediadb/list` 只返回展示字段、不再返回目录，
  引擎会自动再请求旧端点 `mdb/list` 取 `dir_list` 并按 guid 合并，因此不再出现
  「未匹配到媒体库（unknown-path-fields）」的降级；设置页状态显示 `API` 即表示定向扫描生效。
- 未填写账号密码时，自动刷新降级为：`engine.log` 输出待扫描目录 + 尽力更新目录 mtime +
  UI 状态显示「未配置 / 降级」，此时在飞牛影视里手动点一次扫描即可，**不影响 STRM 生成与播放**。

---

## 三、自动化策略（内置，零配置）

| 时机 | 行为 |
|---|---|
| 点「加入媒体库」 | 立即 `202 Accepted`；后台：拉 CMS 详情 → 解析 m3u8 → 写 STRM → 更新索引 → 触发影视扫描 |
| 启动时 | 检查 STRM 根目录；从 `var/strm-index.json` 恢复索引；不扫描全站 |
| 每 6 小时（可调 1–168h；源异常时立即） | 采集源自动修复（1.0.15）：探测预置源，全部失效/健康数不足时从内置候选池 + 远程源清单（TVBox）发现并探测候选，写回 `config.json` 后原地重建 STRM |
| 每 6 小时（可调 1–168h） | 换源迁移（1.0.13）：源已不在预置列表 / 网络不可达的条目，先按当前源找回同名条目并原地重建；随后遍历索引重新拉详情：URL 变化/新增集数 → 重建补写；本地 `.strm` 缺失但资源目录仍在 → 自动补齐；**资源目录整体消失 → 视为用户主动删除，移除索引且不再补写**（1.0.12）；CMS 明确不存在**连续 3 次** → 删除；随后快扫清理孤儿 `.strm` 与空目录 |
| 每 5 分钟 | 空资源目录回收：第一层资源目录 0 个 `.strm` 且超过 5 分钟宽限 → 整个目录（含 nfo/海报）删除并清理索引 |
| 每次变更 | 变更的剧名目录去重后调用影视 `mdb/scan` 定向扫描（`-14` 任务冲突自动停任务重试）；新版影视缺目录字段时自动回退旧端点取 `dir_list`（1.0.12） |
| 手动 | 设置页提供「立即同步 / 立即清理 / 刷新状态」「换源迁移」（1.0.13），以及「已入库条目」列表的逐条「移除」（1.0.12） |

> 引擎**只处理用户主动点「加入媒体库」的条目**，不会抓取全部片源，避免产生大量无人观看的 STRM。

---

## 四、数据与目录

| 路径 | 内容 |
|---|---|
| `/vol2/@appcenter/libretv`（target） | 内置 Node 22 + Next standalone + STRM 引擎 |
| `/vol2/@appdata/libretv/config.json` | 配置（STRM 根目录、密码、影视凭据、预置片源） |
| `/vol2/@appdata/libretv/strm-index.json` | 持久化索引（唯一真实数据，KB 级） |
| `/vol2/@appdata/libretv/state.json` | 引擎运行状态（设置页展示） |
| `/vol2/@appdata/libretv/queue/` | 「加入媒体库」任务队列 |
| `/vol2/@appdata/libretv/{app.log,engine.log}` | 日志 |
| `/vol2/1000/liberTV/strmdata/` | 用户可见的 STRM 根目录（可自定义） |

- 卸载默认保留 `var/`（配置与索引），不递归删除用户 STRM 目录。
- 升级（提升 manifest version）保留 `var/` 与索引。

---

## 五、验证清单（实测结果）

| 项目 | 结果 |
|---|---|
| `fnpack build`（1.0.16） | ✅ 零错误（`--nosign`，社区侧载包），`dist/libretv-1.0.16.fpk`（51.4M，SHA256 `f94a0e15…`） |
| 安装到 /vol2、启动、`/api/auth` 200 | ✅ |
| 引擎单测 / Web 单测 / lint / tsc | ✅ 113 / 500 / 0 / 0 |
| 电影「加入媒体库」→ STRM 落盘 | ✅《沙丘 (2020)》 |
| 剧集「加入媒体库」→ 整季 SxxExx | ✅《庆余年 第一季》46 集 |
| 6h 增量同步 + 孤儿清理 | ✅ checked=2, orphansDeleted=1 |
| 重启应用后索引/STRM 保留 | ✅ 2 条 / 47 个 |
| 飞牛影视自动识别 STRM | ✅ `can_play=1`、`recognition_status=2`（file_monitor 秒级） |
| 影视定向扫描 API | ✅ `code=0 data=true`；`-14` 冲突可停止旧任务 |
| **定向扫描修复（1.0.12）** | ✅ 实机 `state.fnv.lastMode="api"`、`lastError=""`、`飞牛影视刷新成功 library=LibreTV`（媒体库路径由旧端点补齐） |
| **设置页「移除」（1.0.12）** | ✅ 实机 `POST /api/strm/remove` → `dirsRemoved=1 deletedFiles=2 entriesRemoved=1`，索引 18→17，资源目录消失 |
| **尊重手动删除（1.0.12）** | ✅ 实机整目录删除后触发同步：`manualRemoved=1 updated=0`，目录未被重建、索引移除 |
| **换源迁移（1.0.13）** | ✅ 实机：24 条已入库条目中 17 条自动迁到新源（无尽/非凡/猫眼），`migrated=17 skipped=7 failed=0`；STRM 文件名与路径完全不变、影视 media guid 不变（播放进度保留）；迁移后同步只剩 6 条旧源条目报错 |
| **采集源自动修复（1.0.15）** | ✅ 实机隔离环境：2 个失效源 → 发现并探测出 4 个可用源写入 config、1 条条目原地迁移（文件路径不变、内容换新 CDN，21.7s）；真实运行：4 源健康时不切换（`switched=false`）；dryRun/预览、配置接口 1–168h 校验、`sources-backup-*` 归档均通过 |
| **用户自加源保护（1.0.16）** | ✅ 实机换源迁移 dryRun：`checked=24 migrated=10 skipped=14 userSkipped=2`（被跳过的正是手加源 hongniuzy2 的 2 条）；订阅同步不再吸收同 URL 手动源；自动修复 4 源健康时 `switched=false` |
| **默认源修复（1.0.14）** | ✅ 实机：升级回调把旧默认源就地替换为可用源（`sources:legacy->current`，自定义源保留）；新装 `install_callback`/`main` 模板均写入新源；`config/index` 保留 |
| **迁移后播放（1.0.13）** | ✅ 迁移后的 m3u8 直链 200、`application/vnd.apple.mpegurl`；影视定向扫描 `飞牛影视刷新成功 dirs=17` |
| **302 播放** | ⚠️ 需人工点播确认（程序化探测受媒体服务任务状态限制，见 docs/FINAL-VERIFY.md §5、docs/VERIFY-STRM.md §4） |

---

## 六、风险与边界（务必知悉）

1. **CMS 直链时效性**：STRM 写的是源站播放地址，可能因 Token 过期/源站调整失效。6 小时同步是缓解而非根治；
   播放失败时回 LibreTV 重新点一次「加入媒体库」刷新链接。
2. **防盗链**：部分采集站 m3u8 需要 Referer/Cookie，飞牛影视 302 直连可能 403/404。本应用按需求写入直连 URL
   （流量不经过 NAS）；遇到请换源。引擎会在索引标记 `warnings:["no-m3u8"]` 供排查。
3. **302 播放依赖飞牛影视版本与设置**：需影视 ≥ 0.9.1 并开启「直连播放」（设置 → 服务器 → 直连播放，
   `direct_link_enable`）。若播放失败，请先在影视 Web 端人工确认，再判断是否为源站问题。
4. **自动刷新可能降级**：未填媒体账号密码、媒体 API 变更、secret/apiKey 随版本变化时，自动扫描会降级为
   日志提示 + 手动扫描，不影响 STRM 生成与 302 播放能力。1.0.12 已修复「新版 mediadb/list 无目录字段」
   导致的必现降级（见十六节）。
5. **预置片源不由本应用控制**：默认 4 个源健康度无保证（实测优质资源 yzzy-api 本次不可用），连续失败请换源
   （LibreTV → 设置 → 源管理）。
6. **媒体库需用户手动添加一次**：应用无法代替用户创建媒体库；之后新增内容可自动扫描。
7. 同名同年不同源条目会落到同一 STRM 路径，后加入者覆盖内容。
8. 本应用为第三方封装，仅用于技术学习与研究；片源与内容均来自第三方网络。

---

## 七、常见问题

**Q：换了采集源，之前入库的片子还指向旧源、不能追更？**
A：1.0.13 起会自动换源迁移：同步时发现条目所用源已不在 `config.json` 的 `sources` 里（或网络不可达），
会自动在当前预置源中按**原片名**找回同名剧集，并用原文件名/目录**原地重写** STRM，索引切换到新源，
之后追更走新源；飞牛影视因为路径没变，播放进度保留。也可在 **设置 → 媒体库 → 换源迁移** 手动触发，
任务结果会给出「迁移 N / 跳过 M / 失败 K」。找不到同名条目、集数差异过大、或新源条目已存在时会跳过，
不会删除或覆盖现有文件。如需关闭同步时的自动迁移：`config.json` 设 `"migrateOnSourceChange": false`。

**Q：搜索不到任何影视资源（结果一直为空 / 源全部失败）？**
A：先看「搜索」页每个源的状态点：如果**所有源都失败/超时**，通常不是 LibreTV 的问题，而是采集站域名在
NAS 所在网络不可达。国内常见两种原因：① 采集站域名被 **DNS 污染**（解析到无关 IP，连接超时）；
② 域名被阻断（TLS 握手被重置）。可在 NAS 上执行
`curl -m 10 "https://<源地址>?ac=videolist&wd=测试"` 验证；若返回超时/连接重置，就需要**换可用的源**：
- 在 LibreTV 网页 **设置 → 源管理 → 添加** 新的采集接口（苹果 CMS V10 的 `.../api.php/provide/vod`）；
- 或修改 `/vol2/@appdata/libretv/config.json` 的 `sources` 数组（`[{"key":"env_0","name":"源名","url":"..."}]`），
  然后重启应用（应用中心停止/启动），预置源会重新下发到网页；
- 若之前失败过的源被自动停用（源管理里显示「已停用」），点该页的 **一键恢复** 或清除健康度后再试；
- 能出结果但个别源失败属正常（源站本身不稳定），可只勾选可用的源。
> 本仓库 `clash/rules-snippet.yaml` 维护了采集站 CDN 直连规则；客户端播放报「STRM 直连播放异常」时按
> [docs/CLASH-RULES.md](docs/CLASH-RULES.md) 把 CDN 域名设为 DIRECT。

**Q：设置页显示「STRM 根目录不可写」？**
A：到 **应用中心 → LibreTV → 应用设置 → 授权目录**，把该目录添加为「读写」。这是飞牛权限模型的必要一步。

**Q：点了「加入媒体库」，影视库没出现？**
A：检查设置页索引数是否 +1、STRM 目录是否出现文件、飞牛影视媒体库是否指向该目录；未配置自动刷新时手动扫描一次。

**Q：能播放但卡顿/无法播放？**
A：多为源站防盗链或链接失效。换源重新「加入媒体库」，或先在 LibreTV 内直接播放验证源可用。

**Q：Web 打不开 / 忘记密码？**
A：应用中心确认应用运行；`curl http://127.0.0.1:8090/api/auth` 应返回 200。密码在
`/vol2/@appdata/libretv/config.json` 的 `password` 字段，改后重启应用。日志见 `app.log` / `engine.log`。

**Q：在飞牛影视里删掉某部片，过几小时它又自己回来了？**
A：1.0.11 及更早版本里，影视侧删除只删库记录 + `.strm` 文件，LibreTV 索引仍保留该条目，
6 小时增量同步会把缺失文件当「误删」补写回来（影视 file_monitor 随即重新入库）。
1.0.12 起两种方式都能彻底移除：① 设置 → 媒体库 →「已入库条目」里点「移除」（推荐）；
② 直接在飞牛影视里删整部剧（整个资源目录消失）——同步会按「用户主动删除」移除索引，不再补写。
若要保留旧行为（目录丢了也自动补齐），在 `config.json` 设 `"respectManualRemoval": false`。

**Q：如何升级/重装？**
A：提升 `libretv-fpk/manifest` 的 version 后重新构建安装（appcenter 升级会保留 var）；同版本重装会被
appcenter 跳过，需在 Web UI 卸载后重装。

---

## 八、开发与构建

### 环境
- Node.js 22（本地构建）
- `fnpack`（飞牛 NAS 自带 `/usr/local/bin/fnpack`）
- 目标 NAS 可 SSH（`scripts/ssh.sh` 已封装串行锁与重试）

### 构建（本地 → NAS 打包）
```bash
MISSING_ENGINE_FATAL=1 ./scripts/build-fpk.sh
# 产物：dist/libretv-<version>.fpk
# 常用：SKIP_BUILD=1 复用 .next；SKIP_SYNC=1 只本地组装；NODE_VERSION=22.20.0
```

### 安装到 /vol2（非交互）
```bash
# 向导变量文件（UTF-8/LF，无 export、无引号）
cat > /tmp/libretv-install.env <<'EOF'
wizard_strm_root=/vol2/1000/liberTV/strmdata
wizard_password=libretv
EOF
scp dist/libretv-1.0.11.fpk /tmp/libretv-install.env <nas>:/tmp/libretv-deploy/
ssh <nas> 'sudo -n appcenter-cli install-fpk /tmp/libretv-deploy/libretv-1.0.1.fpk -v 2 -e /tmp/libretv-deploy/libretv-install.env'
ssh <nas> 'sudo -n appcenter-cli start libretv'
curl http://<nas>:8090/api/auth
```
或直接 `./scripts/deploy.sh`（含卷校验、载荷完整性检查、root 预授权、健康检查）。

### 测试
```bash
cd libretv
node --test engine/test/     # 引擎单测 81 项
npm run test                 # Web 单测 440 项
npm run lint && npx tsc --noEmit
node engine/cli.js add --data-dir /tmp/strm-test --source <CMS API> --vod-id <id> --type movie
```

### 工程结构
```
libretv/                LibreTV Next.js 15 源码 + engine/（纯 JS STRM 引擎，零 npm 依赖）
libretv/mediaserver/    影视兼容代理（反向代理 + /stream 改写 + HLS 中转）
libretv-fpk/            FPK 工程（manifest / cmd / config / wizard / app / ui）
scripts/build-fpk.sh    构建流水线（Next standalone + Node 运行时 + fnpack）
scripts/deploy.sh       安装部署与健康检查
scripts/ssh.sh          飞牛 SSH 串行封装（锁 + 退避重试）
docs/ARCHITECTURE.md    架构与数据契约
docs/NAS-RECON.md       飞牛环境与影视 API 侦察
docs/VERIFY-STRM.md     STRM 识别/播放链路验证
docs/FINAL-VERIFY.md    最终安装与端到端验证记录
```

---

## 九、影视库播放（1.0.2 新增：应用内兼容代理）

> **安全说明**：应用内置的飞牛影视 API 签名常量（`secret_string` / `api_key`）提取自影视前端
> 公开静态资源，属该接口的客户端公共常量，不是用户凭据；你的飞牛账号密码只保存在 NAS 本地
> `var/config.json`（权限 640），不会上传到任何服务器。


**为什么需要它**：实测飞牛影视 0.9.8 对 `.strm` 只支持**单文件直链**（mp4），HLS(m3u8)
在播放接口会直接报 `DirectLinkPullError`，且默认采集站几乎全部是 HLS。社区通用做法是加
MediaWarp/fntv-proxy 这类代理；本应用把该能力内置，避免额外部署。

**使用方式（全部在应用内完成）**

1. 打开 LibreTV（8090）→ 顶部导航 **「影视库」**（或直接访问 `http://<NAS-IP>:8091/`）；
   > 1.0.11 起 8091 复用 LibreTV 的登录会话：需先在 8090 登录，未登录访问 8091 会跳回登录页。
2. 首次进入按提示登录一次（用你的飞牛影视账号；之后浏览器会记住）；
3. 进入影视 → 点开《沙丘》/《庆余年》→ 播放。

工作原理：

- 8091 是应用内置的反向代理，转发飞牛影视 Web/API（`127.0.0.1:8005`）；
- 代理拦截 `POST /v/api/v1/stream`，把响应里的 `direct_link_qualities[].url` 改写为
  应用中转地址 `/__strm/<签名 token>`，并标记 `is_m3u8=true`；
- 播放器从本应用拉取 m3u8/分片，由 **NAS 统一访问源站**（带 UA/Referer），
  客户端（Mac/手机/平板）只与 NAS 通信——**不需要改动客户端代理，也不受源站防盗链影响**；
- 中转带 HMAC 签名，禁止被当作开放代理使用；随应用启停，日志在 `app.log` 的 `[media-proxy]`。

**边界**

- 播放流量会经过 NAS（不是 302 直连、零流量），这是影视 0.9.8 不支持 HLS 直连的必然代价；
- 飞牛影视 **TV App** 目前无法指定自定义服务器地址，请在手机/平板/电脑浏览器使用
  `http://<NAS-IP>:8091/`；TV 端需等飞牛后续版本支持 HLS STRM；
- 影视 Web 若以后改版（接口/字段变化），代理可能失效；此时 8090 的 LibreTV 与 STRM
  生成/同步不受影响，可在设置中关闭代理（`config.json` → `mediaProxy.enabled=false`）。

---

## 十、远程访问（FN Connect / 飞牛中继）

| 访问方式 | 推荐入口 | 说明 |
|---|---|---|
| 局域网 | LibreTV 8090 + 「影视库」8091 | 兼容代理中转，兼容性最好 |
| 公网直连（有公网 IP/端口映射） | 同上 | 8090/8091 可达即可 |
| **FN Connect / 二级域名 / 飞牛中继** | **飞牛影视原生页面/App** | 中继只转发 fnOS 网关端口，8090/8091 不可达；原生播放由客户端直连源站，不占 NAS/中继带宽 |

> 已实测：FN Connect 中继环境下，使用飞牛影视原生页面播放《沙丘》《庆余年》成功。
> 远程观看者无需打开 LibreTV（8090 仅用于管理员搜索与同步）。
> 个别源若在远程网络不可达/防盗链，请换源重新「加入媒体库」。详见 [docs/REMOTE-ACCESS.md](docs/REMOTE-ACCESS.md)。
>
> **Clash 用户注意**：如果使用代理，采集站 CDN 很可能对代理出口返回 403/404，导致「STRM 直连播放异常」。
> 请按 [docs/CLASH-RULES.md](docs/CLASH-RULES.md) 把 CDN 域名加入 DIRECT（规则文件：[clash/rules-snippet.yaml](clash/rules-snippet.yaml)）。

## 十一、MCP 服务（大模型管理，1.0.3 新增）

应用内置 MCP（Model Context Protocol）服务，DeepSeek Harness、WorkBuddy 等 AI 客户端可通过
MCP 搜索资源、加入影视库、删除 STRM、触发同步与媒体库扫描。

- 连接地址：`http://<NAS-IP>:8092/mcp`（独立端口）或 `http://<NAS-IP>:8090/api/mcp`（同源代理）
- 鉴权：`Authorization: Bearer <MCP_TOKEN>`
- Token 获取：LibreTV → 设置 → 媒体库 → STRM 媒体库 → 底部「MCP 服务」查看/复制/重置
- 仅支持 stdio 的客户端：使用 `mcp/stdio-bridge.js` 桥接
- 删除：`remove_from_library` 默认递归删除整个资源目录，传 `season` 只删该季文件夹（其余季保留）；
- 工具：`search_videos`、`add_to_library`、`list_library`、`remove_from_library`、
  `sync_library`、`cleanup_orphans`、`get_engine_status`、`refresh_media_library` 等

详见 [MCP 接入操作文档](docs/MCP-SETUP.md) / [工具说明](docs/MCP.md)。MCP 服务异常不影响 LibreTV 主 Web；FN Connect 中继下
8090/8092 不可达，MCP 请在局域网或公网直连环境使用。

## 十二、OTA 自动更新（1.0.7 新增）

- 启动后 15 秒 + 每 6 小时检查 GitHub Releases；有新版时顶部出现「更新 vX」按钮；
- 点击后自动下载 `libretv-update-<ver>.tar.gz`、用 release digest 做 sha256 校验、原子替换运行文件并自动重启；
- 失败自动回滚；配置 / STRM 索引 / 媒体库数据保留；
- 1.0.3 及更早版本需手动安装一次 1.0.9 FPK，之后即可页面内一键更新；
- 飞牛应用中心显示的是「安装 FPK 的版本」，OTA 后应用内版本更新但应用中心不变，属正常现象；
- 详见 [docs/UPDATE.md](docs/UPDATE.md)。

## 十三、自动追更与空目录回收（1.0.9 新增）

### 自动追更

- 每次增量同步（默认 6 小时，可在设置中设为 1–168 小时）都会重新拉取已入库条目的详情；
- 如果源站新增剧集（如 9 集 → 30 集），自动在对应剧名目录（或 `Season NN` 子目录）补写新增集的 `.strm`，并触发影视扫描；
- 如果本地 `.strm` 被误删、但资源目录还在（例如只删了几集），同步时自动补齐缺失文件；
- **如果整个资源目录都不在了（例如在飞牛影视里删掉整部剧），按“用户主动删除”处理：移除索引、不再补写**（1.0.12）；
- 同步结果会记录 `episodesAdded` / `filesRestored` / `manualRemoved`，可在引擎日志中查看。

> 想更快追更，把「同步间隔」改为 1–2 小时即可；采集源请求量随条目数线性增加。
> 1.0.12 起「尊重手动删除」默认开启；如仍希望目录丢失后自动重建，可在 `var/config.json` 设
> `"respectManualRemoval": false`（写在顶层，保存设置不会覆盖它）。

### 从媒体库移除（1.0.12 新增）

- 设置 → 媒体库 →「已入库条目」列出当前全部条目（片名/类型/STRM 数/最近同步/失败次数）；
- 点「移除」二次确认后入队异步执行：删除该条目在 STRM 根目录下的整个资源目录（含 nfo/海报）、
  从 `strm-index.json` 移除条目、并触发飞牛影视刷新；也可只删某一季（MCP `remove_from_library` 的 `season`）；
- 与 MCP 的 `remove_from_library` 走同一套引擎逻辑，行为一致；
- 移除后仍可在 LibreTV 搜索并重新「加入媒体库」。

### 空资源目录回收

- 每 5 分钟扫描 `strmdata` 第一层资源目录；
- 若某目录内 **0 个 `.strm`**（例如你在飞牛影视/文件管理里把整部剧删掉了）且目录 mtime 超过 **5 分钟宽限**：
  - 递归删除整个资源目录（含 nfo、海报、字幕等所有文件）；
  - 移除 `strm-index.json` 中引用该目录的条目；
  - 触发飞牛影视扫描，海报墙同步消失；
- 宽限期用于避免与「加入媒体库」任务竞争；只处理 `strmdata` 第一层目录，不会删除 `strmdata` 根目录；
- 可配置（`var/config.json`）：
  - `"cleanupEmptyDirs": false` 关闭空目录回收；
  - `"emptyDirGraceMinutes": 10` 调整宽限分钟数（1–60）。

> 只删除部分集数不会触发整目录回收：下次同步会自动补齐缺失集；只有整个资源目录一个 `.strm` 都不剩时才会回收。

## 十四、自愈看护（1.0.10 新增）

- 应用启动时由 `start.js` 派生一个脱离的 `watchdog.js` 看护进程；
- Node 进程异常退出（崩溃、被 OOM kill、被 `kill -9`）后自动重新拉起，端口恢复；
- 正常停止（应用中心停止、OTA 重启）时看护进程随 stop 标记退出，不会把应用“复活”；
- 重启退避：5s → 10s → 20s → 60s，稳定运行 5 分钟后重置；
- 日志：`/vol2/@appdata/libretv/watchdog.log`（重启原因、退出码、信号、运行时长）；
- 看护逻辑在 `server/` 运行载荷内，可随 OTA 自动更新，无需改动应用中心生命周期脚本。

> 实测：`kill -9` Node 后 1 秒内自动恢复 8090/8091/8092；应用中心停止后确认无进程复活。

## 十五、应用商店送审（1.0.11）

- 上架入口：飞牛先锋开发者应用上架申请（飞书表单）；
- 送审包：`dist/app-store-submission/libretv-1.0.11-store.fpk`（`edition=store`，默认关闭应用内 OTA）；
- 改造内容：8091 复用 LibreTV `ltv_session` 会话鉴权；manifest 补维护者/发布者/主页/changelog；补隐私说明与 5 张送审截图；
- 表单要求：非 root、3 段版本号、名称不以“飞牛”开头、端口有鉴权、路径防穿越、真实截图；
- 审核通过后先进入内测组，内测满一周后开放公测；
- 详细清单：[docs/APP-STORE-SUBMISSION.md](docs/APP-STORE-SUBMISSION.md)。

## 十六、1.0.12 加固（媒体库匹配 / 尊重手动删除 / 条目移除）

### 1. 媒体库匹配修复（新版影视 `mediadb/list` 缺目录字段）

- 实测影视 0.9.8+ 的 `GET /v/api/v1/mediadb/list` 只返回展示字段（guid/title/poster/category…），
  **不再返回 `dir_list`**；引擎原先拿不到目录路径，`state.fnv.lastError` 会一直写
  `未匹配到媒体库（unknown-path-fields）`，自动刷新降级为「utimes 目录 + 等影视 file_monitor」。
- 1.0.12：主端点成功但没有路径时，自动再请求旧端点 `GET /v/api/v1/mdb/list`（该端点仍返回
  `name` + `dir_list`），按 guid 合并目录；扫描仍走 `mediadb/scan`。定向扫描恢复，设置页
  「飞牛影视」状态会显示 `API` 而非 `降级`。
- 相关代码：[engine/fnv-client.js](libretv/engine/fnv-client.js) 的 `listLibraries()` / `mergeLibraryPaths()`。

### 2. 尊重手动删除

- 同步时若某条目对应资源目录（`strmdata` 第一层）整体不存在，视为用户在飞牛影视里主动删除：
  移除索引条目、跳过补写，日志 `资源目录已被手动删除，按用户移除处理（不再补写）`，
  同步统计新增 `manualRemoved`。
- 仅在**整个资源目录消失**时触发；只删部分集数/单季仍按「误删」补齐。
- 开关：`var/config.json` → `"respectManualRemoval": false` 关闭（默认 `true`）。
- 相关代码：[engine/engine-core.js](libretv/engine/engine-core.js) 的 `handleSync()` / `areAllResourceRootsMissing()`。

### 3. 已入库条目列表与「移除」

- 新 API：`GET /api/strm/entries`（索引投影，按片名排序）、`POST /api/strm/remove`
  （校验后入队 `action=remove`，立即返回 `202 {jobId}`）。
- 引擎新增 `handleRemove()`（队列任务 `remove`，支持 `season` / `dryRun`），与 MCP
  `remove_from_library` 共用 [engine/library-remove.js](libretv/engine/library-remove.js)：
  匹配条目 → 定位资源目录 → 删目录 → 裁剪/移除索引 → 触发影视刷新。
- 顺序为「先写索引、再删文件」：即使删除中途失败，残留文件也会被孤儿清理回收，不会反向复活。
- 设置页组件：[src/components/strm-entries.tsx](libretv/src/components/strm-entries.tsx)（二次确认 + 轮询任务结果 + 刷新列表）。

## 十七、换源迁移（1.0.13）

采集站域名经常被墙或整体替换。以前换源后，旧条目的 `sourceApiBase` 已失效，6 小时同步只会报
`fetch failed`，STRM 里的播放地址停留在旧源，也不会再追更。1.0.13 起支持**自动换源迁移**：

- **触发时机**
  - 同步开始前：条目使用的源已不在 `config.json` 的 `sources` 列表中（即换源了）→ 自动迁移；
  - 同步过程中：某条目旧源网络不可达（如被墙）→ 尝试迁移到其它可用预置源；
  - 手动：设置 → 媒体库 →「换源迁移」按钮（入队 `action=migrate`），逐条探测旧源，不可用/条目不存在才迁移。
- **怎么迁**
  1. 在当前预置源里按**原片名**搜索，按「片名完全一致（或包含）+ 年份一致」打分，只接受高置信候选；
  2. 拉新源详情，仍用**原条目的 title/year** 重建 STRM 路径 → 文件名、目录完全不变；
  3. 按旧文件逐个原地覆写播放地址（新源多出的集数按原命名补写；新源缺集时保留旧文件不删）；
  4. 索引 key 换成 `新源::新vodId`，title/year/type 原样保留，`strmPaths` 不变；
  5. 触发飞牛影视定向刷新（路径没变，影视条目与**播放进度不受影响**），之后同步/追更走新源。
- **安全边界**：找不到同名条目、集数差异过大（超过 25% 且 >3 集）、新源条目已存在（key 冲突）时**跳过**，
  不删除、不覆盖任何现有文件；日志与任务结果里都有 `checked/migrated/skipped/failed` 计数。
- **开关**：`var/config.json` → `"migrateOnSourceChange": false` 可关闭同步时的自动迁移（手动按钮仍可用）。
- 相关代码：[engine/cms.js](libretv/engine/cms.js) 的 `searchVods()`、[engine/engine-core.js](libretv/engine/engine-core.js)
  的 `migrateEntry()` / `runSourceMigration()` / `handleMigrate()`；设置页按钮在
  [src/components/strm-panel.tsx](libretv/src/components/strm-panel.tsx)。

## 十七·补、1.0.14 默认源同步修复

1.0.13 及更早版本中，**全新安装**写入的默认采集源来自 `cmd/install_callback`（以及 `cmd/main`/`cmd/upgrade_callback`
的内置兜底模板），这几处硬编码的仍是旧 4 个源（电影天堂/量子/如意/优质），与 `cmd/main` 的
`DEFAULT_SOURCES_JSON` 不同步，导致新装机器仍然使用已被墙的旧源、搜索为空。

1.0.14 起：

- `install_callback` / `main` 的默认配置模板统一为当前可用源（最大/无尽/非凡/猫眼）；
- `upgrade_callback` 增加**默认源迁移**：升级时把 `config.sources` 中 URL 仍为旧默认源的条目
  **就地替换**为当前可用源（保留 `env_*` key，浏览器端选中的源与健康度继续有效），用户自定义源不动；
- 修复后：新装即用可用源；从 1.0.13 及更早升级会自动修正已有 `config.json`，无需手动改文件。

> 仍在使用 1.0.13 且搜索为空的机器：安装 1.0.14（应用中心手动安装或应用内 OTA）即可自动修复；
> 也可临时手动把 `/vol2/@appdata/libretv/config.json` 的 `sources` 改成可用源后重启应用。

## 十八、许可证与致谢

- 本项目以 **AGPL-3.0-or-later** 发布（与上游 LibreTV 一致），见 [LICENSE](LICENSE)。
- 上游项目：[LibreSpark/LibreTV](https://github.com/LibreSpark/LibreTV)；本项目是面向飞牛 OS 的
  原生 FPK 封装 + STRM 引擎 + 影视兼容代理，未修改上游的核心播放/搜索逻辑（仅新增 STRM 相关入口与 API）。
- 上游 fork：<https://github.com/HarmonyRun/LibreTV>。
- 免责声明：本项目仅用于技术学习与研究；所有片源与内容均来自第三方网络，与作者无关。
  请遵守当地法律法规与内容版权要求。
