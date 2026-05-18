#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import childProcess from "node:child_process";

const codexHome = path.join(process.env.HOME, ".codex");
const sessionsRoot = path.join(codexHome, "sessions");
const archivedRoot = path.join(codexHome, "archived_sessions");
const indexPath = path.join(codexHome, "session_index.jsonl");
const historyPath = path.join(codexHome, "history.jsonl");
const sqlitePath = path.join(codexHome, "state_5.sqlite");
const accountsRegistryPath = path.join(codexHome, "accounts", "registry.json");
const officialProvider = "openai";
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const color = {
  cyan: (text) => paint(text, "36"),
  dim: (text) => paint(text, "2"),
  green: (text) => paint(text, "32"),
  red: (text) => paint(text, "31"),
  yellow: (text) => paint(text, "33"),
  bold: (text) => paint(text, "1"),
  magenta: (text) => paint(text, "35"),
};

function paint(text, code) {
  const value = String(text);
  return useColor ? `\x1b[${code}m${value}\x1b[0m` : value;
}

function getConfigPath() {
  return path.join(codexHome, "config.toml");
}

function readConfig() {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    return { provider: null, providers: [] };
  }
  const text = fs.readFileSync(configPath, "utf8");
  const provider = text.match(/^model_provider\s*=\s*"([^"]+)"/m)?.[1] ?? null;
  const providers = [...text.matchAll(/^\[model_providers\.([^\]]+)\]/gm)].map(
    (match) => match[1].replace(/^"|"$/g, ""),
  );
  return { provider, providers };
}

function writeConfigProvider(provider) {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) return false;
  const original = fs.readFileSync(configPath, "utf8");
  const next = original.replace(
    /^model_provider\s*=\s*"[^"]*"/m,
    `model_provider = "${provider}"`,
  );
  if (next === original) return false;
  fs.writeFileSync(configPath, next);
  return true;
}

function readActiveAccount() {
  if (!fs.existsSync(accountsRegistryPath)) return null;
  try {
    const registry = JSON.parse(fs.readFileSync(accountsRegistryPath, "utf8"));
    const account = registry.accounts?.find(
      (item) => item.account_key === registry.active_account_key,
    );
    if (!account) return null;
    return {
      accountKey: account.account_key,
      authMode: account.auth_mode,
      email: account.email,
      plan: account.plan,
    };
  } catch {
    return null;
  }
}

function readRootAuth() {
  const authPath = path.join(codexHome, "auth.json");
  if (!fs.existsSync(authPath)) return { mode: "未登录" };
  try {
    const auth = JSON.parse(fs.readFileSync(authPath, "utf8"));
    if (auth.auth_mode === "chatgpt" || auth.tokens) {
      return { mode: "ChatGPT 登录" };
    }
    if (auth.OPENAI_API_KEY) {
      return { mode: "API Key" };
    }
    return { mode: "未知" };
  } catch {
    return { mode: "无法读取" };
  }
}

function getEffectiveProvider(configProvider, rootAuth) {
  if (configProvider) return configProvider;
  if (rootAuth.mode === "ChatGPT 登录") return officialProvider;
  return null;
}

function getRecommendedProvider(configProvider, rootAuth) {
  if (rootAuth.mode === "ChatGPT 登录") {
    return officialProvider;
  }
  return configProvider;
}

function walkJsonlFiles(root) {
  if (!fs.existsSync(root)) return [];
  const result = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    const stat = fs.statSync(current);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(current)) {
        stack.push(path.join(current, entry));
      }
      continue;
    }
    if (current.endsWith(".jsonl")) result.push(current);
  }
  return result;
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, "utf8").trim();
  if (!text) return [];
  return text.split(/\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function writeJsonl(filePath, rows) {
  fs.writeFileSync(
    filePath,
    rows.length ? `${rows.map((row) => JSON.stringify(row)).join("\n")}\n` : "",
  );
}

function readSessionMeta(filePath) {
  try {
    const firstLine = fs.readFileSync(filePath, "utf8").split("\n", 1)[0];
    const record = JSON.parse(firstLine);
    return {
      id: record.payload?.id,
      modelProvider: record.payload?.model_provider,
      originalProvider: record.payload?.original_provider,
      archived: filePath.startsWith(archivedRoot),
    };
  } catch {
    return { archived: filePath.startsWith(archivedRoot) };
  }
}

function sqliteRows(sql) {
  if (!fs.existsSync(sqlitePath)) return [];
  const text = childProcess.execFileSync("sqlite3", ["-json", sqlitePath, sql], {
    encoding: "utf8",
  });
  return text.trim() ? JSON.parse(text) : [];
}

function sqliteExec(sql) {
  if (!fs.existsSync(sqlitePath)) return "";
  return childProcess.execFileSync("sqlite3", [sqlitePath, sql], {
    encoding: "utf8",
  });
}

function countBy(items, keyFn) {
  const counts = new Map();
  for (const item of items) {
    const key = keyFn(item) ?? "未记录";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function line(char = "─", width = 52) {
  return char.repeat(width);
}

function printTitle() {
  console.log(`\n${color.cyan(line("═"))}`);
  console.log(color.bold(color.cyan(" Codex 历史 Provider 同步工具")));
  console.log(color.cyan(line("═")));
}

function printField(label, value) {
  console.log(`${color.dim(label.padEnd(14, " "))} ${value}`);
}

function printSection(title) {
  console.log(`\n${color.bold(title)}`);
  console.log(color.dim(line()));
}

function formatProvider(provider) {
  if (!provider) return "未知";
  if (provider === officialProvider) return color.green("openai（官方账号）");
  return provider;
}

function formatAuthMode(mode) {
  if (mode === "ChatGPT 登录") return color.green(mode);
  if (mode === "API Key") return color.yellow(mode);
  if (mode === "未登录" || mode === "无法读取") return color.red(mode);
  return mode;
}

function formatCount(value) {
  return color.magenta(value);
}

function stripAnsi(value) {
  return String(value).replace(/\x1b\[[0-9;]*m/g, "");
}

function padAnsi(value, width) {
  const text = String(value);
  const visible = stripAnsi(text).length;
  return `${text}${" ".repeat(Math.max(0, width - visible))}`;
}

function getStatus(state) {
  if (state.rootAuth.mode === "API Key" && state.activeAccount?.authMode === "chatgpt") {
    return {
      label: color.yellow("需要切换根凭据"),
      detail: "cc-switch 已选中 ChatGPT 账号，但 Codex 请求仍会使用 API Key。",
    };
  }

  const provider = state.effectiveProvider;
  const allJsonlSynced = state.metas.every((meta) => {
    return meta.modelProvider === provider && (!meta.originalProvider || meta.originalProvider === provider);
  });
  const allSqliteSynced = state.sqliteProviders.every((row) => row.model_provider === provider);

  if (provider === officialProvider && state.rootAuth.mode === "ChatGPT 登录" && allJsonlSynced && allSqliteSynced) {
    if (state.archivedFiles.length > 0) {
      return {
        label: color.green("已同步到官方账号"),
        detail: `当前还有 ${state.archivedFiles.length} 条归档记录，可按需删除。`,
      };
    }
    return {
      label: color.green("已同步到官方账号"),
      detail: "历史记录、SQLite 和登录态已对齐。",
    };
  }

  if (provider && allJsonlSynced && allSqliteSynced) {
    return {
      label: color.green("已同步"),
      detail: `当前记录已对齐到 ${stripAnsi(formatProvider(provider))}。`,
    };
  }

  return {
    label: color.yellow("需要同步"),
    detail: "Provider 分布不一致，建议执行同步操作。",
  };
}

function printStatusSummary(state) {
  const status = getStatus(state);
  printSection("状态结论");
  printField("状态", status.label);
  printField("建议", status.detail);
}

function printCounts(counts, formatter = (value) => value) {
  if (!counts.size) {
    console.log(`  ${color.dim("无")}`);
    return;
  }
  for (const [key, count] of [...counts.entries()].sort()) {
    printDistributionRow("JSONL", formatter(key), "-", count);
  }
}

function printSqliteProviders(rows) {
  if (!rows.length) {
    console.log(`  ${color.dim("无")}`);
    return;
  }
  for (const row of rows) {
    printDistributionRow(
      "SQLite",
      formatProvider(row.model_provider),
      row.archived ? color.yellow("已归档") : color.green("未归档"),
      row.count,
    );
  }
}

function printDistributionHeader() {
  console.log(
    `  ${color.dim(padAnsi("来源", 10))}${color.dim(padAnsi("Provider", 28))}${color.dim(padAnsi("状态", 10))}${color.dim("数量")}`,
  );
}

function printDistributionRow(source, provider, status, count) {
  console.log(
    `  ${padAnsi(source, 10)}${padAnsi(provider, 28)}${padAnsi(status, 10)}${formatCount(count)}`,
  );
}

function scanState() {
  const config = readConfig();
  const activeAccount = readActiveAccount();
  const rootAuth = readRootAuth();
  const effectiveProvider = getEffectiveProvider(config.provider, rootAuth);
  const sessionFiles = walkJsonlFiles(sessionsRoot);
  const archivedFiles = walkJsonlFiles(archivedRoot);
  const allFiles = [...sessionFiles, ...archivedFiles];
  const metas = allFiles.map((filePath) => ({
    filePath,
    ...readSessionMeta(filePath),
  }));
  const indexRows = readJsonl(indexPath);
  const historyRows = readJsonl(historyPath);
  const sqliteProviders = sqliteRows(
    "SELECT model_provider, archived, COUNT(*) AS count FROM threads GROUP BY model_provider, archived ORDER BY model_provider, archived;",
  );
  const sqliteTotal = sqliteRows("SELECT COUNT(*) AS count FROM threads;")[0]?.count ?? 0;

  return {
    configProvider: config.provider,
    effectiveProvider,
    configuredProviders: config.providers,
    activeAccount,
    rootAuth,
    recommendedProvider: getRecommendedProvider(config.provider, rootAuth),
    sessionFiles,
    archivedFiles,
    allFiles,
    metas,
    indexRows,
    historyRows,
    sqliteProviders,
    sqliteTotal,
  };
}

function printState(state) {
  printTitle();
  printStatusSummary(state);

  printSection("当前状态");
  printField("配置 Provider", formatProvider(state.configProvider));
  if (!state.configProvider && state.effectiveProvider) {
    printField("实际 Provider", formatProvider(state.effectiveProvider));
  }
  printField("实际根凭据", formatAuthMode(state.rootAuth.mode));
  if (state.activeAccount) {
    printField(
      "当前账号",
      `${state.activeAccount.authMode} / ${state.activeAccount.email ?? "未知邮箱"} / ${state.activeAccount.plan ?? "未知套餐"}`,
    );
  } else {
    printField("当前账号", "未检测到官方账号");
  }
  if (state.rootAuth.mode === "API Key" && state.activeAccount?.authMode === "chatgpt") {
    printField("提示", color.yellow("已选中 ChatGPT 账号，但当前请求仍会使用 API Key"));
  }
  printField("推荐目标", formatProvider(state.recommendedProvider));

  printSection("记录统计");
  printField("普通会话", formatCount(state.sessionFiles.length));
  printField("归档会话", state.archivedFiles.length ? color.yellow(state.archivedFiles.length) : formatCount(0));
  printField("线程索引", formatCount(state.indexRows.length));
  printField("输入历史", formatCount(state.historyRows.length));
  printField("SQLite 线程", formatCount(state.sqliteTotal));

  printSection("Provider 分布");
  printDistributionHeader();
  printCounts(
    countBy(state.metas, (meta) => meta.modelProvider),
    formatProvider,
  );
  printSqliteProviders(state.sqliteProviders);
}

function rewriteProviderInJsonl(filePath, provider) {
  const original = fs.readFileSync(filePath, "utf8");
  const next = original
    .replace(/"model_provider":"[^"]*"/g, `"model_provider":"${provider}"`)
    .replace(/"original_provider":"[^"]*"/g, `"original_provider":"${provider}"`);
  if (next === original) return false;
  fs.writeFileSync(filePath, next);
  return true;
}

function syncToProvider(provider) {
  const state = scanState();
  const existingSessionIds = new Set(
    state.metas.filter((meta) => meta.id).map((meta) => meta.id),
  );

  const configChanged = writeConfigProvider(provider);

  let jsonlChanged = 0;
  for (const filePath of state.allFiles) {
    if (rewriteProviderInJsonl(filePath, provider)) jsonlChanged += 1;
  }

  const seenIndexIds = new Set();
  const nextIndexRows = [];
  for (const row of state.indexRows) {
    if (!existingSessionIds.has(row.id) || seenIndexIds.has(row.id)) continue;
    seenIndexIds.add(row.id);
    nextIndexRows.push(row);
  }
  writeJsonl(indexPath, nextIndexRows);

  const seenHistoryKeys = new Set();
  const nextHistoryRows = [];
  for (const row of state.historyRows) {
    if (!existingSessionIds.has(row.session_id)) continue;
    const key = `${row.session_id}:${row.ts}:${row.text}`;
    if (seenHistoryKeys.has(key)) continue;
    seenHistoryKeys.add(key);
    nextHistoryRows.push(row);
  }
  writeJsonl(historyPath, nextHistoryRows);

  const safeProvider = provider.replaceAll("'", "''");
  const changedText = sqliteExec(
    `UPDATE threads SET model_provider='${safeProvider}' WHERE model_provider <> '${safeProvider}'; SELECT changes();`,
  ).trim();
  const sqliteChanged = Number.parseInt(changedText.split(/\s+/).at(-1), 10) || 0;

  printSection("同步结果");
  printField("目标 Provider", formatProvider(provider));
  printField("改写配置", configChanged ? color.green("是") : color.dim("否"));
  printField("改写 JSONL", formatCount(jsonlChanged));
  printField("清理线程索引", formatCount(state.indexRows.length - nextIndexRows.length));
  printField("清理输入历史", formatCount(state.historyRows.length - nextHistoryRows.length));
  printField("改写 SQLite", formatCount(sqliteChanged));
}

function syncToOfficialAccount() {
  const state = scanState();
  if (state.rootAuth.mode !== "ChatGPT 登录") {
    console.log(`\n${color.yellow("当前根凭据还不是 ChatGPT 登录。")}`);
    console.log("请先用 cc-switch 切到官方账号，或执行 `codex logout && codex login`。");
    console.log("然后用 `codex login status` 确认显示 `Logged in using ChatGPT`。");
    return;
  }

  console.log(`\n${color.green("开始同步到官方账号。")}`);
  syncToProvider(officialProvider);
}

function deleteArchived() {
  const state = scanState();
  const archivedIds = new Set(
    state.metas
      .filter((meta) => meta.archived && meta.id)
      .map((meta) => meta.id),
  );

  let deletedFiles = 0;
  for (const filePath of state.archivedFiles) {
    fs.unlinkSync(filePath);
    deletedFiles += 1;
  }

  const nextIndexRows = state.indexRows.filter((row) => !archivedIds.has(row.id));
  const nextHistoryRows = state.historyRows.filter(
    (row) => !archivedIds.has(row.session_id),
  );
  writeJsonl(indexPath, nextIndexRows);
  writeJsonl(historyPath, nextHistoryRows);

  const deletedText = sqliteExec(
    "SELECT COUNT(*) FROM threads WHERE archived=1; DELETE FROM threads WHERE archived=1;",
  ).trim();
  const sqliteDeleted = Number.parseInt(deletedText.split(/\s+/)[0], 10) || 0;

  printSection("归档清理结果");
  printField("删除会话文件", color.red(deletedFiles));
  printField("清理线程索引", formatCount(state.indexRows.length - nextIndexRows.length));
  printField("清理输入历史", formatCount(state.historyRows.length - nextHistoryRows.length));
  printField("删除 SQLite", color.red(sqliteDeleted));
}

function knownProviders(state) {
  const providers = new Set();
  if (state.recommendedProvider) providers.add(state.recommendedProvider);
  if (state.activeAccount?.authMode === "chatgpt") providers.add(officialProvider);
  for (const provider of state.configuredProviders) providers.add(provider);
  if (state.configProvider) providers.add(state.configProvider);
  for (const meta of state.metas) {
    if (meta.modelProvider) providers.add(meta.modelProvider);
    if (meta.originalProvider) providers.add(meta.originalProvider);
  }
  return [...providers];
}

function isProviderFullySynced(state, provider) {
  const jsonlSynced = state.metas.every((meta) => {
    return (
      meta.modelProvider === provider &&
      (!meta.originalProvider || meta.originalProvider === provider)
    );
  });
  const sqliteSynced = state.sqliteProviders.every((row) => row.model_provider === provider);
  return state.effectiveProvider === provider && jsonlSynced && sqliteSynced;
}

function syncMenuProviders(state) {
  return knownProviders(state).filter((provider) => {
    return provider !== officialProvider && !isProviderFullySynced(state, provider);
  });
}

function normalizeProviderChoice(provider) {
  return provider;
}

async function main() {
  while (true) {
    const state = scanState();
    printState(state);

    const providers = syncMenuProviders(state);
    printSection("操作菜单");
    providers.forEach((provider, index) => {
      console.log(`${color.cyan(index + 1)}. 同步所有记录到 ${formatProvider(provider)}`);
    });
    const syncOfficialChoice = providers.length + 1;
    const deleteArchivedChoice = providers.length + 2;
    const refreshChoice = providers.length + 3;
    console.log(`${color.cyan(syncOfficialChoice)}. 同步到官方账号`);
    console.log(`${color.red(deleteArchivedChoice)}. 删除所有归档线程`);
    console.log(`${color.cyan(refreshChoice)}. 刷新状态`);
    console.log(`${color.dim("q")}. 退出`);

    const rl = readline.createInterface({ input, output });
    let answer;
    try {
      answer = (await rl.question("> ")).trim();
    } catch {
      rl.close();
      break;
    }
    rl.close();
    if (!answer || answer.toLowerCase() === "q") {
      break;
    }
    const choice = Number.parseInt(answer, 10);

    if (choice >= 1 && choice <= providers.length) {
      syncToProvider(normalizeProviderChoice(providers[choice - 1]));
    } else if (choice === syncOfficialChoice) {
      syncToOfficialAccount();
    } else if (choice === deleteArchivedChoice) {
      deleteArchived();
    } else if (choice === refreshChoice) {
      continue;
    } else {
      console.log("无法识别这个选项，请重新输入。");
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
