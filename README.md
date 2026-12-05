# 像素崴砖 · pixel-sdu-wh

一个由学生维护的山东大学（威海）三维像素校园。你可以在校园里步行，找到熟悉的建筑、地标和运动场，也能从导览快速前往已配置的地点。项目仍是粗模先行版，建筑精度和交互还在迭代。灵感来自 [HiBUAA](https://hibuaa.com/)。

「像素」指低面数、纯色块的美术风格。「崴」把「山」和「威」合在一起。「砖」既是组成校园的砖块，也是同学们开玩笑说学校像「大专」的自嘲。

## 试玩和导出

有离线包时，用 Chrome 或 Edge 直接打开包里的 `index.html`。从源码开始时，安装 Node.js 24 和 Python 3，在项目目录运行以下命令。

```powershell
npm.cmd ci
npm.cmd run export:offline
```

终端会输出离线 HTML 的路径。另可用 `npm.cmd run dev` 启动地图开发预览。

| 命令 | 产物 |
| --- | --- |
| `npm.cmd run export:offline` | 单文件地图，双击即可在本机浏览器离线游览 |
| `npm.cmd run export:online` | 可部署到 Node.js 与 PostgreSQL 服务器的在线包 |
| `npm.cmd run export:full` | 包含本机工作数据库、照片和核对资料的私有备份 |

## 发布和参与

GitHub 先行版包含应用源码、校园模型定义和复现地图所需的地理数据输入。卫星影像、现场照片及附件、作者的核对原始记录和内部开发文档均保存在私人工作区。需要原始参考资料可以私信联系作者。

- [先行版功能与后续计划](CHANGELOG.md)
- [数据来源与导出说明](help/数据与导出.md)
- [Windows 部署和管理员初始化](help/部署.md)
- [本机使用与验收](help/本机使用.md)
