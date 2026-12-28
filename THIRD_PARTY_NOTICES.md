# 第三方声明

本仓库的第一方源码以 Apache-2.0 提供，项目标识为 NibblesProject。许可全文见根目录 `LICENSE`，与 Apache 软件基金会公布的 License 2.0 文本一致。本文件只说明依赖如何进入使用环境，以及哪些许可没有被本仓库改写。它不构成对第三方代码的再授权。

## 独立安装的依赖

根目录、`local/` 和各云函数 `package.json` 中的依赖，由使用方或包管理器另行安装。`node_modules/` 与 `miniprogram_npm/` 不属于源码快照。这些组件继续使用各自发布者的许可、版权和声明。对应 `package-lock.json` 里第三方条目的版本、解析地址、校验和与许可标识保持原记录。

下表只摘录锁文件中的直接依赖。许可一列是该组件自己的记录，不是本仓库授予的许可。

| 依赖 | 声明范围 | 锁定版本 | 锁文件中的许可 | 出现位置 |
| --- | --- | --- | --- | --- |
| tdesign-miniprogram | ^1.10.1 | 1.10.1 | MIT | 根锁 |
| tdesign-miniprogram | 1.10.1 | 1.10.1 | MIT | `local/` 锁 |
| wx-server-sdk | ^3.0.1 | 3.0.1 | MIT | 根锁，以及 `cloudfunctions/getDormitoryList`、`cloudfunctions/getTeacherDashboardStats` |
| wx-server-sdk | ~2.6.3 | 2.6.3 | MIT | 带锁且声明该范围的云函数 |
| xlsx | 0.18.5 | 0.18.5 | Apache-2.0 | 根锁。这是该版本组件自己的许可 |
| node-xlsx | ^0.21.0 | 0.21.2 | Apache-2.0 | `cloudfunctions/exportInspectionRecords`。这是该组件自己的许可 |
| crypto | ^1.0.1 | 1.0.1 | ISC | `cloudfunctions/resetUserPassword` |

没有 `package-lock.json` 的云函数只保留原来的依赖范围。本仓库不代那些未锁定的依赖声明许可。传递依赖的许可标识仍在各自锁文件的 `node_modules` 条目中，其中包括 ISC、MIT、BSD 和其他标识，没有被统一改成 Apache-2.0。

## 随库分发

本次源码快照没有附带第三方源码或二进制副本，因此没有可以随库改写的第三方许可文本。如果以后把某个依赖的源码或构建产物放进仓库，必须同时保留该依赖自己的许可、版权和必要声明，不能写成已经随本仓库改为 Apache-2.0。
