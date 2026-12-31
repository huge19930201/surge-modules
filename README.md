# 大肥鱼 ApiKeyCasa 每日签到（Surge 模块）

apikey.casa 每日签到领额度，多账号，Token 过期自动续期。

## 安装
Surge → 模块 → 安装新模块，粘贴链接：

```
https://raw.githubusercontent.com/huge19930201/surge-modules/main/ApiKeyCasa.sgmodule
```

启用模块，确认 MITM 已开启且 CA 证书已安装并信任（模块会自动把 apikey.casa 加入 MITM 主机名）。
然后 Safari 打开 https://apikey.casa 登录，进签到页 https://apikey.casa/redeem 停留几秒，收到「大肥鱼凭证捕获」通知即成功。
在 Surge 脚本列表手动运行一次 `ApiKeyCasa Checkin` 验证签到通知。

验证通过后，建议把模块参数「Token获取开关」填 `#` 关掉捕获，减少 MITM 暴露；凭证过期且续期失败时改回留空、重新打开网页登录捕获。

## 参数
- 签到小时 / 签到分钟：默认每天 09:05。
- 清空账号：留空正常签到；填 0 清全部、1/2/… 清对应账号，手动运行一次 Checkin 执行，清完改回留空。

## 说明
- 多账号：切换账号登录并打开签到页即可逐个捕获，按捕获顺序编号。
- Token 过期时自动用 refresh_token 续期；续期会轮换刷新令牌，网页端登录态可能因此失效，重新登录即可，不影响签到。
- Token 只存 Surge 本地持久化存储，不打日志、不外传；但仍是明文，别分享 Surge 配置/日志给他人。
- 签到时刻 Surge 需处于开启状态，iOS 后台可能延迟。
