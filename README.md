# 清账 · macOS 本地版

[返回主分支，查看 Web 版](https://github.com/SII-leozhangchina/qingzhang-bookkeeping/tree/main)

`macos` 分支适合在自己的 Mac 上记账。数据保存在本机文件中，应用通过当前 macOS 用户识别账本。前端、字体及账单解析库随代码提供，无需安装 npm 依赖、构建前端或配置云端数据库。

| 使用场景 | macOS 本地版 |
| --- | --- |
| 打开账本 | 在这台 Mac 上访问回环地址，使用已绑定的系统账号 |
| 多人记账 | 可以为同一台 Mac 的多个系统账号初始化独立账本，再按需共享 |
| 数据迁移 | 手动导入和导出 JSON 备份，和 Web 版之间不会自动同步 |
| 网络访问 | 仅限本机，其他设备无法直接打开本机的邀请和分账链接 |

## 快速启动

准备一台装有 **Node.js 22.13 或更高版本**的 Mac。[下载并解压 macOS 版](https://github.com/SII-leozhangchina/qingzhang-bookkeeping/archive/refs/heads/macos.zip)，或使用 Git 克隆该分支。

```sh
git clone --branch macos --single-branch https://github.com/SII-leozhangchina/qingzhang-bookkeeping.git qingzhang-macos
cd qingzhang-macos
```

用普通用户在包含 `package.json` 的项目根目录打开终端，无需管理员权限。

首次使用时，运行以下命令为当前 Mac 用户创建空白账本的账号绑定。**已有本机数据时跳过这一步**。如果指定目录已存在，脚本会停止，不会重置数据。

```sh
node scripts/init.mjs
```

启动本机服务，以后每次启动只需这条命令。

```sh
node server.mjs
```

打开 [本机账本](http://127.0.0.1:8791/app/)。终端需保持运行，按 `Ctrl+C` 停止。若端口已占用，先检查是否已有服务在运行。**同一个数据目录只能运行一个服务**，即使使用了不同的端口。

首次安装时，如需绑定多个用户，可以用 `node scripts/init.mjs userA userB` 代替默认初始化命令。将参数换成此 Mac 上要使用清账的所有普通账号的短用户名，包括你自己的账号。

## 记账与核对

在「我的账本」展开菜单，或按 `⌘K` 搜索页面名称。

- **核对账目**。导入微信、支付宝和银行账单后，核对重复项和分类建议。单笔详情支持仅本笔、同一商户和关键词三种范围。先查看匹配项，再决定是否一起确认。
- **智能对账**。按账户和月份比对银行余额，定位差异。可以补记、手动核对或确认调整。已有记录发生变化时可复查，对账调整保留撤销记录。
- **账单日历与订阅**。按历史扣款识别周期费用，确认后加入日历，查看未来 7、30 或 90 天的余额预测。计划需要另行保存为流水，标记取消也不会替你向服务商退订。
- **资产负债**。按日期查看快照，比较账户并追溯流水。外币金额使用设置中的参考汇率估算。

## 账号与备份

默认数据目录为 `~/.local/share/firstbooking/accounts/`，与已有本机版兼容。若要试用一个独立的空白账本，可在新终端中指定另一个尚不存在的私有目录和空闲端口。以下设置只对该终端生效，打开 [独立账本](http://127.0.0.1:8792/app/) 即可使用。

```sh
export FIRSTBOOKING_DATA="$HOME/.local/share/qingzhang-sandbox/accounts"
export PORT=8792
node scripts/init.mjs && node server.mjs
```

- 通过「设置」里的数据管理导出或导入完整 JSON 备份。还原前先备份当前账本，完成后核对余额和流水。CSV 仅包含流水。
- 整体迁移时先停止服务，再复制完整数据目录，保留账号绑定和访问权限。目录应由运行服务的用户持有，权限为 `700`。请勿把备份、日志或私有目录放入代码仓库或网页目录。
- 服务只监听 `127.0.0.1`，通过本机连接所属进程的系统用户确定身份。请直接访问本机端口，不要使用反向代理、端口转发或隧道。
- 应用内退出只结束当前会话。离开时请锁定 Mac 或退出系统账号。同一身份运行的程序也可以访问该账本，运行服务的用户和系统管理员能够读取磁盘文件。

## 许可

清账采用 [Apache License 2.0](LICENSE)。随附的 [PDF.js](dist/vendor/PDFJS-LICENSE.txt)、[SheetJS](dist/vendor/SHEETJS-LICENSE.txt) 和[字体](dist/fonts/)保留各自的许可声明。
