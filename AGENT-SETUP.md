# 给 AI Agent 的一键安装指南（FVTT Assistant v1.0.0+）

> 本套件自 v1.0.0 起**零第三方 npm 依赖、零外部 `arcanedesk-cli` 依赖**，仅需 **Node.js 24.x + Chrome**。
> 收到 `fvtt-assistant-<version>.tgz` 后，用户只需把 `.tgz` 文件和下面的一段话交给任意具备终端能力的 AI Agent（Claude Code / Codex / Antigravity / Cursor / OpenCode 等），即可由 Agent 全自动完成安装与接入。

---

## 一、直接发给朋友的复制文案

```text
我发给你一个 fvtt-assistant-<version>.tgz 安装包（把 <version> 换成实际文件名版本）。
请在你的工作区打开你的 AI Agent（Claude Code / Codex / Cursor / Antigravity 都行），把下面这段话直接发给它：

---
帮我安装并配置好本地的 fvtt-assistant-<version>.tgz（路径：<填文件所在路径>）：
1. 先检查本机 Node.js 版本是否 >= 24（不足或未安装就帮我用 winget install -e --id OpenJS.NodeJS.LTS 安装并刷新环境），确认本机有 Chrome。不要安装可选的 5E 不全书或 Python Pillow。
2. 运行 `npm i -g "<.tgz 路径>"`，然后跑 `fvtt --version` 确认全局 CLI 可用。
3. 问我两个问题：① 这次我当 DM 还是 PL（玩家）？ ② Foundry 游戏页的完整网址是什么？
4. 拿到答案后，按你（当前 Agent）实际加载 Skill 的目录，运行：
   `fvtt onboard --mode <dm|pl> --target-url "<网址>" --skills-dir "<你的skills目录>" --no-wait --force`
   （如果是 Claude Code 用 `.claude/skills`，Codex / Antigravity 用 `.agents/skills`，Cursor 用 `.cursor/skills`；也可以直接传 `--agent claude|codex|cursor|antigravity`）。
5. 弹出专用调试 Chrome 后，**不要向我要账号密码**，提醒我自己登录 Foundry，等我回复「登好了」再运行 `fvtt check` 验证全部通过。
---
```

---

## 二、Agent 执行标准流程（5 步闭环）

### Step 1：检查必需前置（仅 Node 24 + Chrome）
```powershell
node -v
```
- 若 `node` 不存在或主版本号 `< 24`：
  - Windows 下运行 `winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements`（或提示用户从 https://nodejs.org/ 安装 Node 24.x），然后刷新 `PATH` 或重开终端再核对 `node -v`。
- **跳过可选依赖**：首次安装**不要**折腾 5E 不全书服务或 Python Pillow，不影响任何连接、角色卡、监听与战斗功能。

### Step 2：一行安装全局 CLI（含内置 4 个 Skill）
```powershell
npm i -g "<path-to>\fvtt-assistant-<version>.tgz"
fvtt --version
```
- 零网络依赖下载，约 1 秒完成；自动注册 `fvtt`、`fvtt-dm`、`fvtt-pl`。
- 若朋友已加入私有仓库 Collaborator，也支持：`npm i -g git+ssh://git@github.com/Nicholasarc/FvttAssistant.git#v<version>`（把 `<version>` 换为实际 tag）。

### Step 3：向用户确认 2 项信息
1. 身份：**PL（玩家）** 还是 **DM（地下城主）**？
2. Foundry 游戏页完整网址（形如 `http://<host>:<port>/game` 或 `https://.../game`）。

> **安全红线**：绝不向用户索要或记录 Foundry 账号密码；绝不关闭或接管用户的日常 Chrome。

### Step 4：非交互一键引导（装 Skill + 写配置 + 拉起独立调试 Chrome）
在用户的跑团工作区目录运行（务必带 `--no-wait`，避免阻塞 Agent 终端）：
```powershell
# 示例（PL 模式，Claude Code）：
fvtt onboard --mode pl --target-url "http://<host>:<port>/game" --agent claude --no-wait --force

# 示例（DM 模式，Codex / Antigravity）：
fvtt onboard --mode dm --target-url "http://<host>:<port>/game" --agent agents --no-wait --force
```
- 自动完成：
  1. 复制 4 个精简 Skill（`fvtt-onboarding` / `fvtt-dm` / `fvtt-pl` / `fvtt-actor`）到对应目录；
  2. 生成 `.fvtt-assistant.json`（PL 默认端口 `9334` + 独立 `chrome-profile-pl`，DM 默认端口 `9333` + 独立 `chrome-profile`）；
  3. 仅在 `127.0.0.1` 启动专用调试 Chrome 并打开目标网址。

### Step 5：等用户自行登录后体检收尾
提醒用户在弹出的独立 Chrome 窗口里用自己的账号登录进入游戏画面，用户确认「登好了」后运行：
```powershell
fvtt check
```
- 全部 `[ OK ]` 即完成接入！
- **常见提示**：
  - `页面停在登录页` → 请用户在弹出的调试 Chrome 里选账号登录进游戏后再重跑 `fvtt check`。
  - PL 模式下提示 `当前账号没有拥有任何 Actor` → 请 DM 在 Foundry 里把对应角色卡的 Ownership 权限给该玩家设为 **Owner**。
  - PL 模式下提示 `当前用户是 GM` → 请改用非 GM 玩家账号登录，或切为 `fvtt mode dm`。
