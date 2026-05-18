# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This repository contains the leaked source code (`src/`) of the Claude Code CLI — Anthropic's official CLI tool for interacting with Claude from the terminal. It was leaked on 2026-03-31 via a source map file in the npm registry. The repo contains only the `src/` directory; there is no `package.json`, `tsconfig.json`, or test runner present. The upstream project uses **Bun** as its runtime and build tool.

**Tech stack**: TypeScript (strict) · Bun runtime · React + [Ink](https://github.com/vadimdemedes/ink) (React for CLI) · Commander.js · Zod v4 · Anthropic SDK · MCP SDK · ripgrep · OpenTelemetry · GrowthBook

Each `.ts`/`.tsx` file has an embedded base64 source map appended at the bottom after the `//# sourceMappingURL=` comment — these are artifacts of the leak and not part of normal development.

---

## Core Architecture

### Startup & Entry Point (`src/main.tsx`)

The CLI entry point uses Commander.js for argument parsing. Before any heavy module evaluation, three side-effects fire in parallel to minimize startup latency:
1. `profileCheckpoint('main_tsx_entry')` — startup profiler
2. `startMdmRawRead()` — fires MDM subprocess reads (macOS `plutil`, Windows `reg query`) in parallel
3. `startKeychainPrefetch()` — fires macOS keychain reads for OAuth + legacy API key in parallel

Feature-flagged modules are loaded via `feature('FLAG_NAME') ? require(...) : null` at module level, which Bun strips at build time via dead code elimination.

### Query Pipeline

The main LLM loop flows through these layers:

```
QueryEngine.ts          ← High-level session manager: tool-call loop, thinking mode,
                           retry logic, token counting, file history snapshots
  └── query.ts          ← Per-turn pipeline: message normalization, compact triggers,
                           tool dispatch, streaming, abort handling
        └── services/api/claude.ts  ← Anthropic SDK call, streaming, cache headers
```

`QueryEngine.ts` owns the multi-turn agent loop. `query.ts` handles a single turn (one LLM call + its tool calls). `services/api/claude.ts` wraps the `@anthropic-ai/sdk` Beta messages API with retry, prompt caching, and multi-provider support (direct Anthropic, Bedrock, GCP Vertex).

### Tool System

**Interface** (`src/Tool.ts`): Defines `ToolDef<Input, Output, Progress>` and the `buildTool()` factory which fills in safe defaults:
- `isEnabled` → `true`
- `isConcurrencySafe` → `false`
- `isReadOnly` → `false`
- `isDestructive` → `false`
- `checkPermissions` → `{ behavior: 'allow' }` (defer to permission system)
- `toAutoClassifierInput` → `''` (skip bash classifier)

**Registry** (`src/tools.ts`): Assembles the active tool list. Tools gated on `USER_TYPE === 'ant'` or `feature('FLAG')` are conditionally required here.

**Implementations** (`src/tools/`): Each tool lives in its own directory, typically:
- `ToolName.tsx` — main implementation (Zod input schema, `call()`, `checkPermissions()`, `renderResultMessage()`)
- `UI.tsx` — Ink/React rendering for tool output in the REPL
- `prompt.ts` — system prompt text describing the tool to the model
- Supporting files (validators, parsers, helpers)

All tools use `buildTool(def)` as their export pattern.

### Permission System

Permission decisions flow through `src/hooks/toolPermission/PermissionContext.ts`, which orchestrates:
1. **Hooks** — pre-approval via `utils/hooks/` (agent hooks, http hooks, prompt hooks)
2. **Bash classifier** — ML classifier for auto-approving safe shell commands (`utils/permissions/bashClassifier.ts`)
3. **Rule matching** — `alwaysAllowRules`, `alwaysDenyRules`, `alwaysAskRules` stored in `ToolPermissionContext`
4. **User prompt** — interactive approval/denial via the REPL permission queue

Permission modes: `default` · `plan` · `bypassPermissions` · `auto`. Mode transitions are managed by `utils/permissions/getNextPermissionMode.ts`.

`ToolPermissionContext` is a `DeepImmutable` object stored inside `AppState` and threaded through every `ToolUseContext`.

### Application State (`src/state/`)

The REPL uses a single shared `AppState` object managed by an external store (not React state, for performance). Components subscribe via `useSyncExternalStore`. Key files:
- `AppStateStore.ts` — state shape and `getDefaultAppState()`
- `store.ts` — `createStore()`, external store implementation
- `AppState.tsx` — `AppStateProvider` React context; re-exports for back-compat
- `selectors.ts` — derived state selectors

### Command System (`src/commands/`)

Slash commands invoked with `/` prefix. Each command directory contains an `index.ts` with a `Command` object export. All commands are registered in `src/commands.ts`. Commands can render JSX (Ink components) via `setToolJSX` or perform side effects and return text.

### CLAUDE.md Memory System (`src/memdir/`, `src/utils/claudemd.ts`)

Memory files are loaded in this order (later = higher priority):
1. Managed memory (`/etc/claude-code/CLAUDE.md`) — org-wide
2. User memory (`~/.claude/CLAUDE.md`) — user global
3. Project memory (`CLAUDE.md`, `.claude/CLAUDE.md`, `.claude/rules/*.md`) — per project, discovered by walking up from cwd
4. Local memory (`CLAUDE.local.md`) — private, not committed

Files support `@path` include directives for composing memory from multiple files.

### Context & System Prompt (`src/context.ts`)

`getSystemContext()` and `getUserContext()` build the system prompt parts. They collect: current date, cwd, git branch/status, shell info, and all CLAUDE.md file contents. Results are memoized; the cache is invalidated when `setSystemPromptInjection()` is called.

### Bridge System (`src/bridge/`)

Bidirectional communication layer connecting IDE extensions (VS Code, JetBrains) with the CLI process. Uses JWT-based auth (`jwtUtils.ts`), WebSocket/SSE transports, and a polling config pattern. `replBridge.ts` + `bridgeMain.ts` manage the bridge lifecycle. Gated on the `BRIDGE_MODE` feature flag.

### Multi-Agent / Swarm (`src/utils/swarm/`, `src/coordinator/`, `src/tasks/`)

Sub-agents are spawned via `AgentTool` (`src/tools/AgentTool/`). `runAgent.ts` executes a sub-agent. Two execution backends:
- **In-process** (`tasks/LocalAgentTask/`) — same process, different context
- **Remote** (`tasks/RemoteAgentTask/`) — teleported to a remote environment

Coordinator mode (`COORDINATOR_MODE` feature flag, `src/coordinator/`) enables a leader–worker pattern where a coordinator agent manages worker agents. Team-level agents use `TeamCreateTool` / `TeamDeleteTool`. Swarm utilities in `src/utils/swarm/` handle reconnection, permission sync, and teammate mailboxes.

### Skills System (`src/skills/`)

Reusable workflows defined as markdown files with frontmatter. Loaded from `bundledSkills.ts` (built-in) or user skill directories (`loadSkillsDir.ts`). Invoked via `SkillTool`. Hooks can be registered from skill frontmatter via `registerSkillHooks.ts`.

### Plugin System (`src/plugins/`)

Built-in and third-party plugins loaded via `builtinPlugins.ts` + `services/plugins/`. Plugins can add tools, commands, MCP servers, and hooks.

### Hooks System (`src/utils/hooks/`)

Event-driven hooks fired at specific lifecycle points:
- `PreToolUse` / `PostToolUse`
- `PreCompact` / `PostCompact`
- `SessionStart` / `Stop`
- `UserPromptSubmit`

Hook implementations: agent hooks (`execAgentHook.ts`), HTTP hooks (`execHttpHook.ts`), prompt hooks (`execPromptHook.ts`). Hook configs are read from `settings.json` at `~/.claude/settings.json` and project `.claude/settings.json`.

### Services (`src/services/`)

| Directory | Purpose |
|---|---|
| `api/` | Anthropic API client, file API, bootstrap data, retry logic |
| `mcp/` | MCP server connection management, official registry, VS Code MCP |
| `oauth/` | OAuth 2.0 flow for claude.ai login |
| `compact/` | Context window compression — auto-compact, micro-compact, reactive-compact |
| `analytics/` | GrowthBook feature flags + event logging |
| `lsp/` | Language Server Protocol manager |
| `plugins/` | Plugin loader and registry |
| `extractMemories/` | Automatic memory extraction from conversations |
| `policyLimits/` | Organization-level policy enforcement |
| `remoteManagedSettings/` | Settings synced from Anthropic backend |

### Feature Flags (`bun:bundle` `feature()`)

Feature flags are resolved at bundle time — inactive branches are dead-code eliminated. Notable flags:

| Flag | Feature |
|---|---|
| `PROACTIVE` | Proactive/background agent mode |
| `KAIROS` | Assistant mode (non-CLI embedding) |
| `BRIDGE_MODE` | IDE extension bridge |
| `COORDINATOR_MODE` | Multi-agent coordinator |
| `AGENT_TRIGGERS` | Cron-triggered agents |
| `VOICE_MODE` | Voice input |
| `MONITOR_TOOL` | MonitorTool for process monitoring |
| `TEAMMEM` | Team memory synchronization |
| `REACTIVE_COMPACT` | Reactive context compression |

---

## Key Patterns

**Circular dependency avoidance**: Imports between high-level modules (e.g., `teammate.ts` → `AppState.tsx` → `main.tsx`) are broken with lazy `require()` at call time rather than top-level import.

**Lazy module loading**: Heavy modules (OpenTelemetry ~400KB, gRPC ~700KB) use dynamic `import()` to defer loading until first use.

**`ToolUseContext`**: The large context object threaded through every tool call. Contains the permission context, app state accessors, abort controller, file state cache, message history, and all session options. Defined in `Tool.ts`.

**Ant-only code**: Some tools and commands are gated on `process.env.USER_TYPE === 'ant'` — these are Anthropic-internal-only features not shipped in public builds.

**`//# sourceMappingURL=` blobs**: Every `.ts`/`.tsx` file in this repo ends with a large base64-encoded source map comment. These are artifacts of the leak (the files are compiled output with embedded maps) and should be ignored when reading or editing source.
