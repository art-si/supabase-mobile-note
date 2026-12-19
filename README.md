# 时光记事（supabase-mobile-note）

Apple Design 风格的时间轴记事本。骨架来自 `supabase-mobile-tms-driver`（uni-app + Vue 3 + Pinia + wot-ui），界面按 Apple Human Interface Guidelines 重新设计：分组式卡片、语义化明暗配色、系统字体、毛玻璃导航层。

## 功能

- 新安装默认使用本机存储。云端使用与 Web 管理端相同的邮箱或手机号及密码登录。管理员在「系统管理 → 参数设置 → 时光记事存储模式」开放给全部用户，或同时指定多个租户和人员。启用账号满足任一授权条件即可使用云端，无需后台角色。云端资格由 `get_note_cloud_access` 根据当前账号判定。
- 本机笔记可离线打开。应用在后台读取公开云端配置；切换云端时可选择是否导入本机记录，导入中会显示条数与图片进度
- 已授权的云端账号可以从「设置 → 备份到本机」复制笔记和图片，之后切换本机存储可离线查看。重复备份只更新未在本机改过的副本，不覆盖本机编辑。
- 时间轴按日展示记录，顶部固定显示含年份的日期。支持搜索、下拉刷新和分页加载，可打开日历按日筛选。日历里的「今日天气」支持定位或手动选择城市，离线时会标记上次缓存。
- 富文本编辑：uni-app editor（Quill 本地内置），支持常用短语、标签、表情、加粗和本机文字草稿
- 图片附件：拍照 / 相册选图，最多 9 张、单张 10MB；本机模式保存到设备，云端模式使用私有桶 `note-images` 与签名 URL
- 笔记管理：新增 / 修改 / 确认删除，正文、标签与图片在移动端和云端管理页互通
- 已授权云端账号的记录先保存在本机，联网后自动同步；已缓存的正文和图片支持离线查看，跨设备编辑冲突可保留为新记录
- 设置中的回收站和编辑历史仅保存在当前设备，支持恢复、批量选择和彻底删除；清理附件前检查其他记录和版本的引用
- 搜索支持关键词、标签及日期范围组合；新建记录可用喂奶、辅食、排便、睡眠和用药模板
- 已获云端授权的账号可以使用笔记 AI。新建笔记时可用底栏的「AI 整理」拆成多条待确认记录，日历里可生成所选日期的「当天小结」，搜索页提供智能搜索。小结和搜索均能打开原笔记。
- 设置：主题色（蓝 / 靛 / 青）、存储方式；登录云端后显示账号与头像
- 外观支持跟随系统、浅色与深色；主题色、系统栏和弹窗材质同步切换

天气仍由 Open-Meteo 提供。预报和城市搜索优先通过本项目的 `note-weather` Edge Function 获取，并支持直连备用。部署函数时需允许本机模式通过项目的公开客户端密钥调用，无需用户登录。

## 技术栈

- uni-app（Vue 3 + Vite + TypeScript），H5 为主，保留微信小程序条件编译
- Pinia 状态管理，wot-ui v2 组件库
- Supabase（项目 `ckbftoopuyophiebamwy`）：Auth + PostgREST + Storage，笔记存 `public.notes`，图片存私有桶 `note-images`，RLS 仅本人可读写

笔记 AI 使用独立的 `note-assistant` Edge Function，由函数核实会话和云端笔记权限。模型调用沿用项目的 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` 服务端配置。可仅设置 `NOTE_AI_MODEL`，在现有线路上使用笔记专用模型；换线路时，需同时配置 `NOTE_AI_BASE_URL`、`NOTE_AI_API_KEY`、`NOTE_AI_MODEL`。无需修改数据表或登录函数。
- 图标：Bootstrap Icons 子集化字体（`pnpm icons:build`）；中文 UI 字体子集（`pnpm font:css`）

## 快速开始

```bash
pnpm install
cp .env.example .env.local   # 填入 VITE_SUPABASE_KEY
pnpm dev:h5                  # 打开终端显示的 Local 地址
```

H5 不固定端口，占用时自动尝试下一端口。同一电脑同时运行时光记事和钓友集时，使用各项目正常启动命令，保留相同的监听地址 `0.0.0.0`，并按各自终端的实际端口访问；使用手机则打开同一终端列出的 Network 地址。支持环境变量的验收脚本请显式设置 `NOTE_REVIEW_URL`，避免访问到其他应用。

其他命令：

```bash
pnpm typecheck        # vue-tsc 类型检查
pnpm build:h5         # 产物输出到 docs/（GitHub Pages 约定）
pnpm build:mp-weixin  # 微信小程序（需先在 manifest.json 填 appid）
pnpm brand:build      # 从时间轴 SVG 生成安卓、鸿蒙、微信和工作台图标
pnpm icons:build      # 重新生成图标字体
pnpm font:css         # 重新生成内嵌 UI 字体 CSS
```

### 应用图标

网页启动页和登录页直接使用 `src/static/favicon.svg`。保留底板的 `id="tile"`，修改源图后执行 `pnpm brand:build`。脚本使用 Playwright，可通过 `NOTE_BROWSER_EXECUTABLE` 指定 Chrome。

- Android 的桌面图标由同一次生成写入 `android/app/src/main/res/drawable-nodpi/`。新版系统使用前景和背景两层，旧版系统使用合成图。
- 鸿蒙桌面图标的前景、背景和启动图会同步生成到 `harmony/AppScope/resources/base/media/`。构建时执行 `pnpm harmony:sync` 同步内置网页。
- 微信小程序登录页使用 `src/static/brand/app-mark.png`。移动端工作台使用同一张图片上传后的地址，在系统参数 `mobile.workspace_icons` 中更新 `note` 的 `iconUrl`。
- `brand/app-icon.png` 为 1024 × 1024 的完整方图，用于微信公众平台的小程序头像和应用市场图标。发布前核对两个平台的展示图片。

### 鸿蒙手机和平板

鸿蒙工程位于 `harmony/`，支持 HarmonyOS NEXT 5.0（API 12）及以上。ArkWeb 从应用包加载 H5 页面、字体、图标和 Quill，断网也能打开本机记录。系统选图、拍照、大致位置和长图保存使用鸿蒙的授权或选择器。本机笔记和图片归当前应用的数据目录。

使用 DevEco Studio 26.0.0 和配套 HarmonyOS SDK。安装前端依赖后执行 `pnpm harmony:sync`，再用 DevEco Studio 打开 `harmony/` 运行 `entry`。修改 H5 后重新执行同步命令。命令行构建时将 DevEco 的 `tools/hvigor/bin` 加入 PATH，将 `DEVECO_SDK_HOME` 指向 DevEco 的 `sdk`，然后执行 `pnpm build:harmony`。HAP 输出到 `harmony/entry/build/default/outputs/default/`。真机安装需要在 DevEco 的 Signing Configs 中配置对应设备的签名。

应用市场发布包使用 HarmonyOS SDK 26.0.0.105 Release 构建。打包后检查 `.app` 内 `pack.info` 的 `apiVersion.releaseType` 为 `Release`，再上传至 AppGallery Connect。

### Android 手机测试包

测试包使用 Capacitor 加载打包进应用的 H5 页面，支持 Android 7.0 及以上；这是用于真机验证的调试包。手机应用与浏览器各自保存本机笔记，卸载应用或清除应用数据会删除应用内的本机笔记。

安装 JDK 21、Android SDK 36 和 Build-Tools 35.0.0 后，设置 `ANDROID_HOME` 指向 SDK 目录，执行：

```powershell
pnpm build:h5
pnpm exec cap sync android
cd android
.\gradlew.bat :app:assembleDebug
```

生成文件位于 `android/app/build/outputs/apk/debug/app-debug.apk`。测试包固定使用本地 `android/app/shiguang-debug.keystore`（Git 忽略）签名，请备份并在更换打包电脑时沿用该文件，缺失时不要重新生成不同的密钥。

仅用于全新模拟器调试时，可执行 `gradlew.bat :app:assembleDebug -PnoteEmulator=true`，生成独立包名 `com.shiguang.notes.emulator` 的调试包，使用 Android 默认调试证书。

Android 系统栏使用 Capacitor 注入的 `--safe-area-inset-*` 与 CSS `env()` 合并计算，三键导航、手势导航和横屏侧边安全区共用这套间距。微信小程序的自定义顶部栏另外避让原生菜单胶囊。

覆盖更新时保持包名 `com.shiguang.notes` 与上述签名不变，递增 `android/app/build.gradle` 的 `versionCode`，并同步应用版本。直接安装新版即可保留本机笔记，无需卸载。已交付的 1.0.8（109）和 1.0（1）使用同一证书。旧包及新包的证书 SHA-256 均应为 `39c6ddf89820b34bd34f6a942536f06f02bc6983d63178c65baba86a6aa76d56`。


### Android 应用市场正式包

正式版使用包名 `com.shiguang.notes`。先构建最新页面，再生成 release APK。

```powershell
pnpm build:h5
pnpm exec cap copy android
cd android
.\gradlew.bat :app:assembleRelease
```

将 `app/build/outputs/apk/release/app-release-unsigned.apk` 用应用的正式发布密钥签名，再用 Android SDK 的 `apksigner verify --verbose --print-certs` 核对证书。每次市场更新沿用同一正式签名并递增 `versionCode`。密钥和口令由发布人保管在代码库之外。

应用市场使用[公开隐私政策](https://gitee.com/art-si/supabase-mobile-note/blob/codex/app-privacy-policy/PRIVACY.md)。应用内政策源文件为 `src/static/privacy-policy.html`。修改政策时同步更新公开版本和应用内版本标识。

已安装同包名调试版的设备无法直接覆盖为市场版。切换前可在设置中导出本机笔记，确认备份后再迁移。本机笔记随卸载而删除。

## 数据库

`supabase/migrations/` 按序定义 `public.notes`、RLS、图片附件与私有桶 `note-images` 策略、富文本内容列。
远端库带有 TMS 的迁移历史，本仓库的 schema 变更用 `supabase db query --remote -f <file>` 直接执行，
不要在本仓库运行 `db push` / `db pull` / `migration repair`。

## Skills

`.agents/skills/` 内置 22 个 skill（apple-design、supabase、wot-ui-v2、project-code-quality 等），
开发约定见 `AGENTS.md`。
