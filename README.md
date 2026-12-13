# 像素崴砖 · pixel-sdu-wh

一个由学生维护的山东大学（威海）三维像素校园。你可以在校园里步行，找到熟悉的建筑、地标和运动场，也能从导览快速前往已配置的地点。项目仍是粗模先行版，建筑精度和交互还在迭代。灵感来自 [HiBUAA](https://hibuaa.com/)。

在右上角小地图下方选择「春」「夏」「秋」「冬」。初次打开时是夏天。浏览器允许本地存储时，下次打开会保留你的选择。春天有新叶，秋天的树冠逐渐转黄、转红，冬天可看屋顶、草地和松树上的积雪。四季共用同一张可通行地图。

建筑立面以现场照片、航拍与学校公开影像校准。选定立面的窗洞几何使用 Campus Open Suite 进行离线比对，由本项目以低面数和顶点色重新实现。Copyright © 2026 Campus Open Suite 发起人及核心维护团队。[Campus Open Suite](https://github.com/chuqidai-dev/campus-open-suite) · [上游许可](https://github.com/chuqidai-dev/campus-open-suite/blob/main/LICENSE)

含光楼校名牌图形取自山东大学公开的视觉识别手册，校名和校徽用于复原校园实物。[山大文化网](https://culture.sdu.edu.cn/sdln/sjsb.htm)

## 离线游览

用 Chrome 或 Edge 打开下载的 `index.html`，无需联网即可游览校园。也可以把同一个文件放到静态网站上供访客访问。需要从源码生成文件时，先完成下面的首次安装，再按「生成离线地图」的步骤操作。

## 在 Windows 上从源码运行

### 首次安装

第一次运行时，先安装 Node.js 24 和 Python 3，再在项目文件夹打开 PowerShell，运行下面的命令。

```powershell
npm.cmd ci
```

### 访客预览

```powershell
npm.cmd run dev
```

打开 PowerShell 显示的网址。访客预览只提供地图游览。

### 本机管理员使用

```powershell
npm.cmd run dev:local:admin
```

平时在本机上传照片、核对地图，都用这条命令。它会打开独立的 Chrome 或 Edge 窗口，自动登录 `admin`。已有的投稿、照片和核对记录会继续保留。

每次启动都使用项目里的最新地图。网页里发布或回滚的版本会留在历史记录里。要备份当前地图，使用下方的全量导出命令。

本机 `admin` 只能通过启动命令进入。要测试普通账号，在平时使用的浏览器里打开 `http://127.0.0.1:5178/`，再注册或登录。

用完后，在运行命令的 PowerShell 窗口按 `Ctrl+C`。

## 导出

在项目文件夹运行对应命令。导出文件默认保存在项目下的 `local/exports/`，完成后 PowerShell 会显示完整路径。

目录名示例 `pixel-sdu-wh-000003-full-map-0002-code-0001`。前面的 `000003` 是导出序号，数字越大越晚。`map-0002` 是地图版号，`code-0001` 是代码版号。三组数字从 1 开始。再次导出相同内容会沿用版号，并分配新的导出序号。

已有的旧导出按原生成时间补号，之后的导出接着编号。早期导出如果无法核实代码版号，目录名会显示 `code-0000`。

目录里的 `export-manifest.json` 记录完整版本信息。全量备份里的 `map.revision` 是本机地图发布版次，和导出地图版号分别记录。

导出目录是独立副本，可以整份移动或删除。项目源码、本机数据库、投稿照片和核对记录仍保存在原项目里。删除某份导出会移除那份副本。

### 生成离线地图

```powershell
npm.cmd run export:offline
```

命令输出路径里的 `index.html` 包含完整界面和地图。可以双击打开，也可以直接上传到静态托管服务。游客打开网页后即可游览，无需配置后端。改完源码后要重新导出。

离线版和本机管理员启动时使用同一份项目地图。

### 生成删档内测版

```powershell
npm.cmd run export:beta
```

内测版开放注册、登录、多人同屏、校园公频和无人机飞行赛。账号、聊天和飞行排行保存在本次部署的本地数据库中。更新部署或重建实例时可能清档。进站公告可以在 `local/beta-notice.txt` 编辑，改完重新导出。[CloudBase 云托管部署步骤](help/部署.md#在-cloudbase-部署删档内测版)

### 打包给服务器部署

```powershell
npm.cmd run export:online
```

### 全量备份

全量备份包含当前地图、本机账号、投稿、照片和核对记录。先按 `Ctrl+C` 停止本机服务，再在项目文件夹运行。

```powershell
npm.cmd run export:full
```

## 验证地图

先在项目根目录完成安装，按下面的顺序运行。浏览器测试会打开无界面的 Chrome。若脚本找不到浏览器，可用环境变量 `CAMPUS_CHROME` 指定可执行文件路径。

```powershell
npm.cmd run test:geo
npm.cmd run build
npm.cmd run test:spatial
npm.cmd run test:api
npm.cmd run test:browser
npm.cmd run test:community
```

`test:spatial` 读取刚编译的场景，检查楼梯两端、逐级标高、桥上桥下和往返路线。修改建模数据后可先运行 `npm.cmd run compile:scene`，再单独运行这项检查。校内高程结合地形栅格、照片和人工估计，用于游览与碰撞判断。个别平台和台阶仍待实测。

调试在线构建时可设置 `$env:CAMPUS_DEBUG_MAPS='1'`，随后运行 `npm.cmd run build`。生成的 `.map` 文件只供本地排查问题，发布前请清除该变量并重新构建。离线地图始终打包成单个 HTML。

## 发布和参与

GitHub 先行版包含应用源码、校园模型定义和复现地图所需的地理数据输入。卫星影像、现场照片及附件、作者的核对原始记录和内部开发文档均保存在私人工作区。需要原始参考资料可以私信联系作者。

- [先行版功能与后续计划](CHANGELOG.md)
- [数据来源与导出说明](help/数据与导出.md)
- [Windows 部署和管理员初始化](help/部署.md)
- [本机使用与验收](help/本机使用.md)
