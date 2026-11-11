# 蓝格服务器迁移记录｜2026-11-05

状态：**数据、配置和运行时已完整搬到新机并通过内网验收，但没有切换流量**。旧机 `8.153.150.87` 仍然是生产，DNS 仍指向旧机，新机 `114.98.228.157` 处于「待切换」。Worker 全程没有启动，也没有设置开机启动。

本轮按用户确认的口径执行：整机搬迁（后端代码与依赖、PostgreSQL、Redis、`.env`、三个站点静态资源、Nginx vhost、TLS 证书）；重新做一致性快照，不复用 10-29 的旧包；以线上现有文件为准，不改本地代码、不发布本地版本、不跑 migration / seed；允许旧机临时 503 停写；先内网验证不切 DNS；新机 API 保持回环 online 待切换。

## 结果一句话

新机上 PostgreSQL 131 张表 9535 行、Redis 592 个键、1616 个站点文件、`.env` 密钥与 OSS 配置全部与旧机快照对上；API 只在 `127.0.0.1:3100` 提供 `live/ready` 且三项依赖正常。旧机原样继续服务。

## 各阶段

- **P0 探测**：SSH 主机指纹核对通过（`SHA256:Me1IxXZRjW2MvP1LRJ85fydbEJVuHXo5f2aceBJcxnk`），目标机 3100 / 5372 / 6380 空闲，imana 站点与 5432 / 6379 / 80 / 443 正常，旧机 api+worker 均 online。9 项门禁全过。
- **P1 一致性快照**：停写窗口 `06:29:14Z → 06:34:42Z`（328 秒）。PG 用 `pg_export_snapshot()` + `pg_dump -Fc --snapshot` 同一 MVCC 快照导出，逐表 `count/md5` 零漂移；Redis 导出 600 条（18 个带 TTL）。5 个备份包 SHA-256 全匹配，1617 个源文件零差异。窗口结束后旧机完全解冻。
- **P2 新机环境**：11 个包上传并逐个 `stat` 校验；装好 Node 22.23.2 / pnpm 11.17.0 / PM2 7.0.4、中文字体与 LibreOffice，PDF 自检通过；三站点文件落地，`drizzle` SQL 65 份与线上一致；没有抢占任何现有端口或服务。
- **P3 恢复**：建独立 PG 18.6 实例（5372）与独立 Redis 8.8.4（6380），`pg_restore --exit-on-error` 恢复 131 表；Redis 按 `RESTORE + PEXPIREAT` 保留原始绝对到期时间，跳过 8 个已过期的 `bull:*:stalled-check` 锁键。三份 vhost 与证书只放进暂存目录，没有激活。用只含 API 的临时 ecosystem 启动 `lg-vicp-api`。18 项门禁全过。
- **P4 内网验收**：12 项全过，含 `live=200`、`ready` 的 redis/database/storage 三项正常、API 启动后 PG 逐表指纹不变、Redis 零新增键、AI 配置解密成功、中文 PDF 自检、证书有效期、双写防护、旧机仍在生产。
- **P5 交接**：补采了源机 9 个面板 include 片段并暂存（这是 P3 预检时发现的真实配置缺口）；写好回退脚本与交接清单；复核旧机、DNS 和改动边界。

## 数据水位与终态

| 项目 | 值 |
| --- | --- |
| PG 快照时间 | `2026-11-05T06:29:17.450Z`（UTC） |
| PG | 131 张表 / 9535 行，含 `drizzle.__drizzle_migrations` 64 条；编码 UTF8、`en_US.UTF-8`，扩展 `pg_trgm`、`plpgsql` |
| Redis | 导出 600 条、恢复 592 个键；保留 10 个绝对 TTL，8 个锁键按过期跳过 |
| 站点文件 | 1617 个（`.env` 单独按白名单核对），目标机 1616 个哈希零差异 |
| 新机端口 | PG `127.0.0.1:5372`、Redis `127.0.0.1:6380`、API `127.0.0.1:3100` |
| 新机进程 | 仅 `lg-vicp-api`（PM2，注入 `NODE_ENV=production`），无 worker |
| `.env` | 只改 `HOST`、`PORT`、`REDIS_URL`；`DATABASE_URL` 逐字未变（源本来就是 `127.0.0.1:5372`）；JWT / AI 加密密钥 / `STORAGE_*` / OSS 全部逐字保留，权限 600 |
| 旧机 | API + Worker 均 online，`live/ready` 正常，`.env` 哈希 `e70395bf…` 未变，Nginx conf 回到原始哈希 `d497a540…`，无冻结标记、无残留 state 文件 |
| DNS | `lgapi.zblack.cn` 仍解析到 `8.153.150.87`，未切换 |

## 过程中出现过的问题（均已修复，证据保留）

1. P1 第一次停写窗口被 watchdog 继承的 SSH fd 卡住，源机在备份开始前就解冻；该次快照标记 `ABORTED`，重做后才通过。
2. 窗口内抓到的 `api-nginx.conf` 含临时 503 规则，解冻后重新采集；冻结态配置没有进入交付包。
3. Redis 漂移判定最初把 8 个运行时锁键自然过期误判为写入，改为「允许 `bull:*:stalled-check` 过期，禁止任何新增键或任何其他删除」。
4. P2 主控同时连源机和目标机时大文件上传报 `No such file`，改成只连目标机的独立上传器。
5. P3 三次失败依次是：`/root` 目录 700 导致 postgres 无法写日志、`pg_restore -l` 的 TOC 不含 `OWNER TO` 语句导致角色没建、dump 为 600 root 导致 postgres 读不到。分别改日志路径、改从 schema SQL 解析 owner、把 dump 复制进 PGDATA 后恢复。
6. PM2 把 `.cjs` ecosystem 当普通脚本执行（进程名变成文件名、3100 未监听），改用 `.json` ecosystem 并加进程名断言。
7. 目标机 Nginx 是宝塔定制版，三份 vhost 依赖 `cache_one`、`quic/http3` 和面板 include；在「不写激活目录」前提下无法做完整 `nginx -t`，改为输出依赖清单，并补采了 9 个 include 片段暂存。
8. P4 的 OSS 抽样返回 `403 UserDisable`，在源机用同样 5 个对象做对照后确认两边完全一致，属既有 OSS 账号状态，不是搬迁差异。
9. 旧机复核脚本里 `head -c 60000` 截断换行导致 `nginxTest` 段丢失，补换行后重采到完整结果。

## 已知限制 / 切换前必办

- **这不是最新生产数据**。快照水位是 `06:29Z`，旧机之后一直在写。正式切换必须重新停写、重新同步 PG 和 Redis，不能直接拿这份副本上线。
- **Nginx 还没激活**：3 份 vhost、2 份证书、9 个 include 片段都在 `/root/lg-migration-2026-11-05/` 下。切换时要放进面板目录，并在宝塔 Nginx 上下文里 `nginx -t` 通过后再 reload。目标机已具备 `cache_one`、`ngx_cache_purge`、`http_v3_module`，但面板 `extension/`、`well-known/`、`cert/dist/` 目录还不存在。
- **端口不一致**：vhost 里 `proxy_pass http://127.0.0.1:3000`，待切换 API 在 3100。切换时二选一：改 vhost 到 3100，或把 API 端口改回 3000，不能两个都不动。
- **没有开机启动**：PG 5372 用 `pg_ctl`、Redis 6380 用 daemonize 启动，均未注册 systemd；没有做 `pm2 startup` / `pm2 save`。切换前要定好启动与自恢复方案。
- **Worker 仍禁止启动**，也没有新增 crontab / timer。是否启动、何时启动由切换时决定。
- **OSS `403 UserDisable`**：源机同样报错，属既有账号状态，需业务侧处理，否则文件预览/下载会失败。OSS 对象本体本轮不搬，DB 里 `object_key` 引用保持不变。
- **TLS 证书 `2026-12-16` 到期**，切换前确认续期。
- **DNS 未切**，`lgapi` / `lgadmin` / `lgapp` 仍指向旧机；旧机下线时机另行决定。

## 没有做的事

不改 DNS、不停旧机业务、不 reload 生产 Nginx、不启动 Worker、不跑 migration / seed、不发布本地代码、不改 OSS 对象本体、不做 `pm2 startup` / `pm2 save`。

## 改动边界

本轮写入只落在 `.tmp/lg-migration-2026-11-05/`、`docs/deploy/evidence/lg-migration-2026-11-05/`、`docs/deploy/server-migration-2026-11-05.md` 和计划文件里。没有修改任何已跟踪源码，也没有改 `deploy/.env.deploy`（仍指向旧机）。`git status --short` 在 backend 范围显示的 173 项已跟踪改动是会话前既有 / 会话期间用户自己的本地编辑，本轮「以线上版本为准」，这些本地文件没有参与搬迁。

## 证据

目录：`docs/deploy/evidence/lg-migration-2026-11-05/`。

- `p0-*.json`、`p0-gate.json`：两机基线、SSH 指纹与端口。
- `p1-gate-attempt1.json`（ABORTED）、`p1-gate.json`（SNAPSHOT_VALID）、`p1-*-backup.json`、`p1-source-*.json`：快照、漂移、包摘要。
- `p2-upload-*.json`、`remote-run-*.json`：上传与运行时安装。
- `p3-apply-attempt1..3.json`（三次失败）、`p3-apply-result.json`、`p3-restore-remote.json`、`p3-target-verify-raw.json`、`p3-gate.json`：恢复与 18 项门禁。
- `p4-source-oss.json`、`p4-target-verify-raw.json`、`p4-gate.json`：12 项验收与 OSS 新旧机对照。
- `p5-final-source-check.json`、`p5-includes-download.json`、`HANDOVER.md`、`rollback-target.sh`：旧机终态、配置补采、交接与回退。

敏感原始备份只放在本机忽略目录 `.tmp/lg-migration-2026-11-05/private/`，仓库证据只含时间、路径、数量与摘要，不含任何密钥明文。
