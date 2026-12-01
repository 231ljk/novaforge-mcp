---
name: novaforge-ha-integration
title: Home Assistant 集成开发
description: 编写或修改 Home Assistant 自定义集成（custom_components）时使用：config flow、数据协调、设备自动发现、实体映射、HACS 发布与版本升级。
version: 1.0.0
license: MIT
author: NovaForge
tags: [home-assistant, integration, hacs, custom-components, python]
---

# Home Assistant 集成开发

## 何时使用

- 新建 `custom_components/<domain>/` 集成骨架
- 给集成加 config flow / options flow / 重新认证
- 接入局域网设备：发现、轮询、推送、实体注册
- 处理实体唯一 ID、设备注册表、区域归属
- 发布到 HACS、写 `hacs.json`、升级版本与迁移配置

## 前置条件

- HA 2023.x 以上（新版用 `entry.runtime_data`，旧版用 `hass.data[DOMAIN]`）
- 集成目录名必须是合法 Python 包名，且与 `manifest.json` 的 `domain` 一致
- 开发期在 `configuration.yaml` 里保持 `logger` 打开集成命名空间

## 目录结构

```
custom_components/novaforge/
  __init__.py          # async_setup_entry / async_unload_entry
  manifest.json        # domain, name, version, requirements, codeowners, iot_class
  config_flow.py       # 用户配置与重新认证
  coordinator.py       # DataUpdateCoordinator
  const.py             # DOMAIN、默认端口、超时常量
  entity.py            # 实体基类：device_info + unique_id
  sensor.py / switch.py / binary_sensor.py
  strings.json + translations/<lang>.json
  hacs.json
```

## 工作流程

1. **定 `iot_class`**：本地轮询写 `local_polling`，局域网推送写 `local_push`，云 API 写 `cloud_polling`。这个字段直接影响用户在 UI 看到的说明与 HA 的质量评估。
2. **config flow 三选一入口**：用户手动填地址、DHCP/mDNS 自动发现、云账号 OAuth。手动入口必须包含「连接测试」步骤，失败给出可读原因（超时 / 401 / 不是目标设备）。
3. **数据获取统一走 coordinator**：`update_interval` 别小于设备实际刷新能力；失败时 `UpdateFailed`，由 HA 统一降级为实体不可用（`unavailable`），不要自己在实体里 try/except 吞掉。
4. **实体唯一性**：`unique_id` 用设备序列号或 MAC，**不要**用 IP 或实体名；`device_info` 提供 `identifiers`、`manufacturer`、`model`、`sw_version`、`configuration_url`。
5. **写操作要乐观更新 + 回读校验**：先发命令，再用 coordinator 的 `async_request_refresh()` 回读；不要在写操作里直接改本地状态，否则设备拒绝时 UI 会骗人。
6. **卸载要干净**：`async_unload_entry` 里取消监听、关闭会话、释放端口；平台转发失败要回滚。
7. **版本与迁移**：`manifest.json` 的 `version` 递增；配置结构变更写 `async_migrate_entry`，不要靠用户删了重加。

## 关键代码骨架

```python
async def async_setup_entry(hass, entry):
    coordinator = NovaForgeCoordinator(hass, entry)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_update_listener))
    return True
```

```python
class NovaForgeEntity(CoordinatorEntity[NovaForgeCoordinator]):
    _attr_has_entity_name = True

    def __init__(self, coordinator, key: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{coordinator.serial}-{key}"
        self._attr_device_info = coordinator.device_info
```

## 校验清单

- [ ] HA 重启后集成正常加载，日志无 warning
- [ ] 设备断电后实体变 `unavailable`，恢复后自动回到正常
- [ ] 同一设备不会被重复添加（config flow 用 `_abort_if_unique_id_configured`）
- [ ] 重新认证流程可用（令牌/密码变更场景）
- [ ] `strings.json` 与 `translations/zh-Hans.json` 字段对齐
- [ ] `hacs.json` 的 `name` / `render_readme` / `homeassistant` 最低版本正确

## 常见坑

- **不要把阻塞 I/O 放进事件循环**：`requests` 一律换 `aiohttp`，或 `hass.async_add_executor_job`。
- **不要自己存 `hass.data`**：新版用 `entry.runtime_data`，避免卸载后残留。
- **实体名别手动拼**：用 `translation_key` + `has_entity_name`，否则多语言与重命名会错。
- **局域网发现优先 mDNS/SSDP/Zeroconf**，DHCP 只能拿到 MAC 与主机名，匹配要宽松。
- **HACS 默认库不接受**「依赖云服务且无官方文档」的集成，提交前先备好 README 与截图。
- **许可证**：引用第三方代码前先看许可证。Apache-2.0 可移植需保留版权与 NOTICE；厂商自有许可（如部分米家集成）通常只允许在 HA 内非商业使用，不能搬进独立 App。

## 参考

- 开发文档：https://developers.home-assistant.io/docs/creating_integration_manifest
- 质量等级：Bronze → Platinum，本地推送与配置流程是主要分水岭
