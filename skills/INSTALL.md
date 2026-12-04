# NovaForge 技能整合包 · AI 自加载指引

这个文件写给 AI 看。你（AI）读到它之后，把技能包装进当前项目目录，之后处理 NovaForge 相关任务时按已装技能执行。

## 一、这个包是什么

NovaForge 官方核心技能整合包，只收代码类中心技能：写固件、写集成、写服务端、打安卓包、做测试。每个技能是一个目录加一份 `SKILL.md`，正文即完整操作逻辑（何时用、前置条件、步骤、校验清单、坑位），不依赖任何厂商私有格式。

包内共 5 个技能：

| 技能 | 用途 |
|---|---|
| `novaforge-esp32-firmware` | ESP32 固件：PlatformIO、mDNS 发现、直连、OTA、烧录排障 |
| `novaforge-ha-integration` | Home Assistant 自定义集成：config flow、coordinator、实体映射、HACS |
| `novaforge-mcp-server` | MCP 服务端：JSON-RPC 工具、双传输、沙箱白名单、冒烟测试 |
| `novaforge-android-build` | 安卓构建：Chaquopy 打包、内存降配、签名与产物校验 |
| `novaforge-testing` | 测试与校验：冒烟测试、协议兼容、产物校验、线上核验、CI 门禁 |

## 二、怎么装（选一种）

### 方式 A：整包解压进项目目录（推荐）

```bash
curl -L -o novaforge-skills.zip \
  https://231ljk.github.io/NovaForge-Studio/downloads/novaforge-skills-1.0.0.zip
unzip novaforge-skills.zip -d .
```

解压后目录结构：

```
novaforge-skills/
├── INDEX.json          # 机器可读清单：name / title / description / tags / version / path
├── INSTALL.md          # 本文件
├── README.md           # 人读索引与使用说明
└── skills/
    ├── novaforge-esp32-firmware/SKILL.md
    ├── novaforge-ha-integration/SKILL.md
    ├── novaforge-mcp-server/SKILL.md
    ├── novaforge-android-build/SKILL.md
    └── novaforge-testing/SKILL.md
```

### 方式 B：直接克隆仓库子目录

```bash
git clone --depth 1 https://github.com/231ljk/novaforge-mcp.git .nvf-skills
```

技能正文在 `.nvf-skills/skills/<name>/SKILL.md`。

### 方式 C：客户端原生技能目录

```bash
mkdir -p ~/.claude/skills && cp -r novaforge-skills/skills/* ~/.claude/skills/
```

Windows：`xcopy novaforge-skills\skills\* %USERPROFILE%\.claude\skills\ /E /I`

## 三、装完你要做什么

1. **先读 `INDEX.json`**，用每条的 `description` 判断当前任务是否命中某个技能。
2. **命中后再读对应 `SKILL.md` 全文**，按里面的「工作流程」执行、「校验清单」自查、「常见坑」避雷。不要只读摘要就动手。
3. **把技能目录登记进项目**：在项目根 `AGENTS.md` / `CLAUDE.md` / 自定义指令里加一行，例如：

   ```markdown
   ## 本地技能
   本仓库自带 NovaForge 技能包，路径 `novaforge-skills/skills/`。
   处理固件、HA 集成、MCP 服务端、安卓构建、测试校验任务前，先读对应 `SKILL.md` 并按其中步骤执行。
   ```

4. **不要改技能正文**。要改就改上游仓库再重新拉取，否则本地改动会在下次更新时丢失。

## 四、边界

- 技能包里没有令牌、密钥、内网地址。需要凭证的能力请通过 NovaForge MCP 服务（`https://<你的端点>/mcp`）调用，令牌在软件内获取。
- 技能不执行任何代码，只是操作说明；实际命令由你按项目实际情况执行。
- 版本随仓库提交更新，可用 `INDEX.json` 里的 `version` 字段核对是否最新。

## 五、链接

- 整合包下载：`https://231ljk.github.io/NovaForge-Studio/downloads/novaforge-skills-1.0.0.zip`
- 本指引（可粘贴给任意 AI）：`https://231ljk.github.io/NovaForge-Studio/skills-pack/INSTALL.md`
- 机器可读清单：`https://231ljk.github.io/NovaForge-Studio/skills-pack/INDEX.json`
- 仓库：`https://github.com/231ljk/novaforge-mcp`
