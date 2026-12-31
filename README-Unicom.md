# 中国联通 · 净化与签到（镜像锁定版）

原作者：[Tag36/Surge](https://github.com/Tag36/Surge) 的 `unicom.sgmodule`，
2026-12-31 镜像到本仓库并锁定版本（签到脚本 v1.0.6、净化脚本 v1.3.2），
脚本文件原样保留，仅把模块内的 script-path 改为本仓库地址，
避免上游更新未经审查就自动生效。原始脚本逻辑与版权归原作者所有。

## 安装
Surge → 模块 → 安装新模块，粘贴：

```
https://raw.githubusercontent.com/huge19930201/surge-modules/main/Unicom.sgmodule
```

## 使用
1. 启用模块，确认 Surge MITM 已开启、CA 证书已信任
   （模块声明域名：m.client.10010.com、img.client.10010.com、
   activity.10010.com、act.10010.com、loginxx.10010.com）。
2. 打开中国联通 App，进入一次「签到」页面，收到「账号 1 凭证已保存」
   通知即抓取成功；若提示补充自动续期凭证，重启一次联通 App。
3. 手动运行一次 `Unicom-Sign-Task` 验证，之后每天 08:15 自动签到
   （28 天话费红包每日签到 + 月签有礼自动领取 + 连签/红包/积分汇总通知）。

## 说明
- 登录态只保存在 Surge 本地存储，通知不显示手机号；不要分享 Surge 配置/日志。
- 只想要签到不要净化：模块参数里 `Hide` 开头开关全改 `false`，
  `EnableSign`、`SignCapture` 保持 `true`。
- 抓完所有账号后可把 `SignCapture` 改 `false` 减少 MITM 暴露；
  登录态失效时再打开并重进一次签到页。
- 上游有新版时先审查再手动同步到本仓库，不自动跟随。
