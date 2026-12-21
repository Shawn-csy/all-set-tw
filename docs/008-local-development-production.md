# 本機開發／正式分離

本專案的正式 Worker 可以執行在同一台 macOS／OrbStack 主機上，但正式服務不應該直接使用開發 checkout、開發 image 或 dev D1。正式容器使用預先打包的單一 Worker runtime，資料只寫入本機 D1，正式 stack 不啟動雲端備份。

```text
開發者工作區
  └─ npm run dev:orbstack
       └─ finance-dev
            ├─ 完整 dev dependencies
            ├─ wrangler.local.toml
            └─ repository/apps/worker/.wrangler（dev D1）

git push main
  └─ GitHub Actions hosted validation
            └─ 同一台主機的 self-hosted runner（label: finance-production）
                 └─ build finance-worker-production:<commit>
                      └─ finance
                           ├─ runtime-only image + 單一 workerd
                           ├─ wrangler.production.local.toml（本機 D1 binding）
                           └─ $FINANCE_PRODUCTION_ROOT/state（正式本機 D1／Queue state）
```

因此，刪除開發 checkout、停止 `finance-dev`，都不會刪除正式 image、正式容器或 Cloudflare D1。正式資料不在 repository，也不在開發容器的 bind mount 裡。

## 本機正式環境

正式部署的預設資料根目錄是：

```text
~/.local/share/taiwan-fin-hub-production
```

也可以用 `FINANCE_PRODUCTION_ROOT` 指定固定路徑。部署腳本會在這個目錄建立：

- `state/`：正式本機 D1、Queue 與 Wrangler local state
- `vars/.dev.vars`：正式 Worker 的 secrets 與環境變數，不進 Git
- `secrets/config_encryption_key`：從 macOS Keychain 產生的 Docker Secret
- `wrangler-config/`：正式 Wrangler 設定快取
- `release.json`：目前 image tag、source commit 與是否含未提交修改
- `docker-compose.yml` 與 `.env`：讓正式容器不依賴 repository 也能重啟

第一次部署前，先建立正式 secrets 檔。不要直接把開發檔複製成正式設定後不檢查內容：

```bash
export FINANCE_PRODUCTION_ROOT="$HOME/.local/share/taiwan-fin-hub-production"
mkdir -p "$FINANCE_PRODUCTION_ROOT/vars"
cp apps/worker/.dev.vars.example "$FINANCE_PRODUCTION_ROOT/vars/.dev.vars"
# 編輯正式的 TEAM_DOMAIN、POLICY_AUD、VAPID 與其他必要設定
npm run deploy:local-production
```

`CONFIG_ENCRYPTION_KEY` 會由 `taiwan-fin-hub/config-encryption-key` Keychain 項目讀取；也可以在執行部署時明確提供同名環境變數。

正式 image 使用 `docker/orbstack/worker.production.Dockerfile`。部署依 Docker Engine 的架構建置 image，Apple Silicon 上的 OrbStack 使用 `linux/arm64`，避免模擬執行。Dockerfile 在 builder stage 使用完整依賴建置 Web，runtime stage 只保留 Worker workspace 的 production dependencies、Wrangler/Workerd、Worker source 與建置後的 Web assets；Browser Rendering 透過 Worker `BROWSER` binding，不在正式 image 內安裝 Chromium 或開發用 GUI libraries，也不會把 dev container 的 `node_modules` 或 `.wrangler` 帶進正式 runtime。

正式設定中的 D1 binding 使用本機持久化 D1，啟動時只套用 local migrations。Compose 不包含 `finance-d1-sync`，部署不執行雲端 migration、匯出或匯入，也不要求 `wrangler.private.toml`。過去的雲端副本與 `state/backup-status.json` 即使仍存在，也只代表歷史狀態，不代表有持續備份。

部署會沿用 repository 的 `XDG_CONFIG_HOME=.wrangler-config` Wrangler OAuth 登入狀態，並把登入設定複製到獨立的 production root；若 production 的 OAuth 到期時間較新，保留較新的登入資料，避免被 checkout 的舊 refresh token 覆蓋；不需要把 API token 放進 shell 或 Docker Compose。若 OAuth refresh token 已過期，先在 repo root 執行一次 `XDG_CONFIG_HOME=.wrangler-config npx wrangler whoami` 完成瀏覽器重新授權，再重新部署。

正式容器以 `finance` 名稱執行，固定提供 `127.0.0.1:8787`。Cloudflare Tunnel 若要對外提供 `finance.shawnup.com`，仍只需指向這個主機埠；Tunnel 不會改變正式 D1 的位置。

## Push 後部署

`.github/workflows/ci.yml` 的 `deploy-local-production` job 只有在 push 到 `main` 且 validation 通過後執行。它需要同一台正式主機註冊一個 GitHub self-hosted runner，並加上 `finance-production` label。

Runner 只需要在暫存 checkout 中執行 build/deploy；正式容器實際使用的 image、Compose 檔與 D1 state 都位於 `FINANCE_PRODUCTION_ROOT`。因此稍後清除 runner checkout 或本機開發目錄，不會影響正在執行的 `finance`。

若不使用 GitHub Actions，也可以在 repository 根目錄手動執行：

```bash
npm run deploy:local-production
```

這會 build 新 image、以不可變的 image tag 更新 `finance`，並等待本機 D1 readiness 與 runtime smoke test 通過。偵測到舊版 `finance-d1-sync` 容器時部署會停止，請先核對備份並單獨停用及移除該容器；正式資料的 bind mount 不會被刪除。它不會停止或重建 `finance-dev`。部署版本會記錄在 `release.json`；若工作樹未提交，檔案也會明確標記 `dirty: true`。連接器所需的遠端 Cloudflare 功能仍需對應認證；本機 D1 儲存與部署不依賴備份認證。

## 停止、重啟與清理

```bash
docker stop finance
docker start finance
curl http://127.0.0.1:8787/api/runtime
```

刪除正式容器或 production root 都不會刪除 Cloudflare D1；但 production root 內的本機 D1 是日常主資料，刪除 production root 會失去本機主資料，也會失去放在同一目錄的本機自動備份。若仍要清理，應先自行保存資料庫與 secrets：

```bash
docker rm -f finance
# 此指令只刪除容器；請保留 $FINANCE_PRODUCTION_ROOT
```

手動雲端備份工具仍保留，但只有明確執行時才會寫入雲端，且須自行準備備份設定與認證。若日後要以既有雲端快照重建正式本機 D1，可使用下列指令讓流程先停止 production、還原、再重新啟動；請先確認雲端副本的時間：

```bash
LOCAL_PRODUCTION_RESTORE=true \
FINANCE_PRODUCTION_ROOT="$HOME/.local/share/taiwan-fin-hub-production" \
npm run restore:local -- --confirm
```

停用自動雲端備份後，本機磁碟損毀或誤刪的資料沒有新的雲端復原副本。此設定只取消 D1 備份，並不取消銀行同步排程、Cloudflare Tunnel 或 Browser Rendering 等連接器功能。

## 記憶體與備份匯出

正式 Worker 對 workerd 設定 `MINIFLARE_WORKERD_V8_FLAGS=--max-old-space-size=128 --optimize-for-size`，
以每個 isolate 的 V8 heap 門檻促進 GC。這不是整個容器的 128 MB 上限；Node、各 isolate、
D1 與 native allocations 仍共用 Compose 的 2 GiB 限額。沒有明確 heap 門檻時，即使只回應
簡單 HTTP 請求，Miniflare/workerd 內部跨 Worker 呼叫也會累積 native memory，與金融資料量無關。
上游仍有 [workerd #6894](https://github.com/cloudflare/workerd/issues/6894)；heap 設定降低累積，
但不能保證消除 Linux allocator fragmentation，升級 runtime 時仍須重跑長時間測試。

正式容器限制 glibc 使用兩個記憶體 arena，將 trim 和 mmap 門檻設為 128 KiB，以減少原生記憶體滯留。
正式 runtime 每 30 秒重新讀取容器上限，檢查容器常駐記憶體（排除可回收的 inactive file cache）與 D1 readiness。
Docker healthcheck 讀取最近一次成功的檢查時間，只接受 45 秒內的結果，與 runtime 共用一次 D1 查詢。
本機健康檢查每分鐘從六次 D1 查詢降為兩次。公開的 `/health` 仍即時驗證 D1。
記憶體用量連續三次達到容器限額的 75%，或 `/api/ready` 連續三次失敗時，runtime 記錄原因並關閉
workerd。Docker 依 `restart: unless-stopped` 重新啟動，並沿用原本的 D1 bind mount。
可用 `docker logs finance` 查看觸發原因，用 `docker inspect --format '{{.RestartCount}}' finance` 查看重啟次數。

選用的手動備份工具以 Node 22 內建 SQLite 開啟唯讀交易，逐筆匯出允許清單內的應用資料表，
不再使用會把整份 SQL 經 workerd 載入記憶體的 `wrangler d1 export --local`。
匯出先驗證完整應用 schema，缺少資料庫、資料表或空快照時停止，不清除雲端備份。
SQL 暫存檔權限為 `0600`，完成或失敗後清除；文字使用 hex SQL literal 保留 NUL、換行與引號，
整數與 BLOB 由 SQLite 序列化。讀取期間的交易確保各資料表屬於同一快照。

Worker、migration 與備份必須指向同一份資料：

- `WORKER_STATE_PATH`：`/workspace/apps/worker/.wrangler/state/v3`。
- Wrangler 與匯出工具的 `LOCAL_D1_PERSIST_TO`：`/workspace/apps/worker/.wrangler/state`，由工具加上 `v3`。
- 在主機上對應 `$FINANCE_PRODUCTION_ROOT/state/state/v3`。不可改為較外層的 `state/v3`，那可能是舊資料庫。

可用不掛載正式資料的隔離容器重現記憶體測試（移除 V8 flags 可量測原始行為）：

```bash
docker run --rm --memory 768m --memory-swap 768m \
  -e MINIFLARE_WORKERD_V8_FLAGS='--max-old-space-size=128 --optimize-for-size' \
  -e MALLOC_ARENA_MAX=2 -e MALLOC_TRIM_THRESHOLD_=131072 -e MALLOC_MMAP_THRESHOLD_=131072 \
  -e MEMORY_TEST_D1=true --entrypoint node finance-worker-production:latest \
  /workspace/scripts/check-workerd-memory.mjs
```

預設送出 60,000 次請求，每 5,000 次記錄 workerd RSS；不含正式程式碼、憑證或金融資料。

## 本機 D1 快照與復原

正式 Worker 啟動約 5 秒後在獨立程序執行 SQLite 線上備份，成功後每小時再執行，失敗時每 5 分鐘重試。用 `docker logs finance 2>&1 | grep '\[snapshot\]'` 檢查。若最近成功時間超過 90 分鐘，檢查磁碟空間、掛載權限與容器日誌。

`$FINANCE_PRODUCTION_ROOT/backups/finance-<毫秒時間戳>.sqlite` 包含完整 D1，檔案權限為 0600。備份通過完整性與資料表檢查後才發布並輪替。保留最近 24 個小時、7 個日曆日及 4 個七天區間各自最新的快照（按 Unix 時間分組，重複只保留一份）。手動備份請另取檔名。快照不包含佇列、密鑰及環境設定，須另外安全保存原始設定與加密金鑰。同機備份無法防範整台主機或磁碟損毀。

復原前先在隔離目錄複製快照，以 `sqlite3 副本.sqlite 'PRAGMA integrity_check'` 確認結果為 `ok`，再以獨立的 Worker 和連接埠驗證。正式復原須排空流量、停止 worker，將原本 `state/state/v3/d1/miniflare-D1DatabaseObject/` 內對應的資料庫和同名 WAL、SHM 一起移到安全位置。將驗證過的快照複製為原資料庫檔名並保留原擁有者與權限。啟動 worker，檢查 `/api/ready` 與資料內容後再開放流量。僅回滾程式版本時沿用現有資料，避免覆寫新交易。
