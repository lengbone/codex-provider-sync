# Codex 历史 Provider 同步工具

这是一个本地小工具，用来同步 Codex 的历史记录 Provider，让同一批历史会话在不同 Provider 或官方账号模式下都能显示出来。

重点说明：账号切换由 `cc-switch` 负责，本工具不切换账号、不登录账号、不复制 token。本工具只做一件事：把 Codex 本地历史记录里的 Provider 标记同步到你当前想使用的 Provider。

## 适用场景

当你用 `cc-switch` 在 API Key Provider 和官方 ChatGPT 账号之间切换后，Codex 的历史记录可能因为 Provider 不一致而显示不全。这个工具可以把本地记录同步到当前目标 Provider，例如：

- 同步到官方账号：`openai`
- 同步到自定义 API Provider：例如 `86gamestoreai_api`
- 删除已经归档的线程记录

## 运行方式

先进入本工具目录：

```bash
cd codex-provider-sync
```

然后运行：

```bash
./run.sh
```

也可以直接用 Node 运行脚本：

```bash
node ./codex-provider-sync.mjs
```

## 正确使用流程

先用 `cc-switch` 切换到你要使用的账号或 Provider。

如果你要使用官方 ChatGPT Plus 账号，先通过 `cc-switch` 切到官方账号，然后确认：

```bash
codex login status
```

理想状态应该显示类似：

```text
Logged in using ChatGPT
```

然后运行本工具，选择“同步到官方账号”。

如果你要使用自定义 API Provider，例如 `86gamestoreai_api`，先通过 `cc-switch` 切到对应 API Key 配置，再运行本工具，选择同步到对应 Provider。

## 这个工具会修改什么

工具会根据你的选择同步这些本地记录：

- `~/.codex/sessions`
- `~/.codex/archived_sessions`
- `~/.codex/session_index.jsonl`
- `~/.codex/history.jsonl`
- `~/.codex/state_5.sqlite`
- `~/.codex/config.toml` 里的 `model_provider`

它不会修改、复制或迁移登录凭据。

## 这个工具不会做什么

- 不负责账号切换
- 不负责登录官方账号
- 不复制 `~/.codex/auth.json`
- 不复制 `~/.codex/accounts` 里的 token
- 不修复 API Key 权限
- 不把 API Key 变成 ChatGPT Plus 权限

这些都应该交给 `cc-switch` 或 Codex 官方登录流程处理。

## 常见问题

如果同步到官方账号后仍然 401，先检查：

```bash
codex login status
```

如果显示的是 API Key，说明当前 Codex 实际请求仍然走 API Key，不是官方 ChatGPT 登录。请先用 `cc-switch` 切到官方账号，再运行本工具同步记录。

如果出现 refresh token 相关错误，不要手动复制旧的 token 文件。直接重新登录官方账号，或者让 `cc-switch` 重新切换到正确账号。

## 文件说明

- `codex-provider-sync.mjs`：同步工具主程序
- `README.md`：使用说明
- `run.sh`：快捷启动脚本
