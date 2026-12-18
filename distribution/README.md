# Agent Mobile Host

在 macOS / Linux 上运行本机脚本管理页和手机终端宿主。需要 Node.js 20+、npm 及可选平台依赖。安装时无需全局安装 Bun。

```sh
npm install -g --allow-remote=root http://121.41.12.23:8790/releases/agent-mobile-host-1.0.5.tgz
am start
```

`am start` 在前台运行并打开本机浏览器。用 `am open` 再次打开，`am status` 查看连接，`am pair` 显示一次性配对码。按 Ctrl+C 停止。无图形环境可用 `am daemon`。自建中继使用 `AM_RELAY_ENDPOINT`。

浏览器授权链接、配对码和终端输出都可能包含敏感数据，请勿转发。绑定手机将授予该手机当前系统用户的终端权限。仅运行你信任的脚本，脚本文件保存在 `~/.config/agent-mobile/scripts.json`。已绑定设备可在控制台撤销。

[源码及手机端使用方法](https://github.com/dwy124610/agent_mobile) · [安装页](http://121.41.12.23:8790/)
