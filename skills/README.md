# NovaForge 官方技能库

面向所有 AI 的官方技能集合，只收代码类中心技能：写固件、写集成、写服务端、打安卓包、做测试校验。每个技能就是一个目录加一份 `SKILL.md`：正文即步骤、校验清单与坑位，模型读到即可执行，不依赖任何厂商私有格式。

## 技能清单

| 技能 | 用途 | 标签 |
|---|---|---|
| [novaforge-esp32-firmware](novaforge-esp32-firmware/SKILL.md) | ESP32 固件：PlatformIO、mDNS 发现、直连、OTA、烧录排障 | esp32, platformio, iot |
| [novaforge-ha-integration](novaforge-ha-integration/SKILL.md) | Home Assistant 自定义集成：config flow、coordinator、实体映射、HACS | home-assistant, hacs |
| [novaforge-mcp-server](novaforge-mcp-server/SKILL.md) | MCP 服务端：新增工具、双传输、沙箱、白名单、冒烟测试 | mcp, json-rpc, python |
| [novaforge-android-build](novaforge-android-build/SKILL.md) | 安卓构建与签名：Chaquopy 打包、内存降配、apksigner | android, gradle, apk |
| [novaforge-testing](novaforge-testing/SKILL.md) | 测试与校验：冒烟测试、协议兼容、产物校验、线上核验、CI 门禁 | testing, ci, verification |

不再收的技能（官网维护、客户端接入、品牌规范）已归档到 [`archive/skills/`](../archive/skills/)，保留仅供查阅，不再通过 `skill.list` 暴露。

## 三种装载方式

### 1. 整合包（推荐给本地项目）

下载 `novaforge-skills-1.0.0.zip`，解压后得到 `novaforge-skills/`，直接放进项目目录；`INSTALL.md` 是给 AI 看的自加载指引，`INDEX.json` 是机器可读清单。

- 包：<https://231ljk.github.io/NovaForge-Studio/downloads/novaforge-skills-1.0.0.zip>
- AI 指引：<https://231ljk.github.io/NovaForge-Studio/skills-pack/INSTALL.md>
- 清单：<https://231ljk.github.io/NovaForge-Studio/skills-pack/INDEX.json>

### 2. 通过 MCP（所有客户端通用）

```json
{"name": "skill.list", "arguments": {}}
{"name": "skill.get",  "arguments": {"name": "novaforge-esp32-firmware"}}
{"name": "skill.search", "arguments": {"query": "OTA"}}
```

也可以用 resources：`resources/list` 会列出 `skill://<name>/SKILL.md`，`resources/read` 取正文。

### 3. 原生技能客户端（Claude Code / Claude Desktop）

```bash
cp -r skills/novaforge-* ~/.claude/skills/                       # macOS / Linux
xcopy skills\novaforge-* %USERPROFILE%\.claude\skills\ /E /I    # Windows
```

## 写新技能

1. 新建目录 `skills/<kebab-case-name>/`
2. 建 `SKILL.md`，开头是 front matter：

```markdown
---
name: my-skill
title: 一句话标题
description: 何时使用 + 覆盖范围（这段会被 skill.list 展示，也是模型选择技能的唯一依据）
version: 1.0.0
license: MIT
author: NovaForge
tags: [tag1, tag2]
---
```

3. 正文固定小节：`## 何时使用` `## 前置条件` `## 工作流程` `## 校验清单` `## 常见坑` `## 参考`
4. 同步 `skills/INDEX.json` 与上面的清单表
5. 跑 `python tests/smoke_test.py`，`skill.list` 的 count 应随之变化
6. 提交 PR / 推送 main

## 准入标准

进本库的技能必须满足：产出可验证的代码或产物（固件、集成、服务端、安装包、测试脚本），且能被一条命令判定成败。纯文案、品牌、站点排版、客户端填表类内容不收。

## 规范

- 只写可执行的内容：命令、路径、参数、报错原文与对应处置
- 不写「根据实际情况调整」这类空话，不确定的标「未验证」
- 不出现真实令牌、密码、序列号；示例统一用占位符
- 中文为主，技术名词保留英文原文
