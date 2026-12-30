# 页间 · PageSpace

页间是一款在本地浏览器中编排写真集的 Web 应用。先用原片安排整本书的节奏，再把同名精修图放入指定文件夹。页间会更新引用，同一张照片在不同页上的取景各自保留。

本仓库由原来的 macOS 版 PageSpace 项目发展而来，现仅维护 Web 版。

**1.7.0** · [Docker 启动说明](#docker-启动) · [操作指南](Docs/Guide.md)

## 排一本样书

1. 新建样书，连接原片目录。支持 HEIC、JPEG、PNG 和 TIFF。可按文件名搜索，筛选未使用、已用未精修或需要处理的照片。
2. 双击缩略图添加，或拖到纸面上。封面、封底各占一个单页，内页按跨页排列。用整书总览调整顺序。
3. 拖动圆形手柄缩放整个图框和照片。双击照片进入裁切，拖白色边缘改变取景范围。开本、出血线、安全区、中缝、网格和吸附都可调整。
4. 连接精修目录。例如将原片 `Forest.HEIC` 的成图导出为 `Forest.jpg`。如果比例变化，先逐框复查。遇到重名时，可在照片菜单指定版本。
5. 选中照片查看有效 DPI。拖动图框手柄或在框内放大时，检查器会实时更新读数，显示还能放大多少。点击顶部的 DPI 读数，查看全书中清晰度余量最小的照片。
6. 进入翻阅模式检查留白，最后导出样书 PDF。导出采用成品尺寸，封面和封底各一页，每个内跨页合成一页。**出血线和辅助线仅在编辑时显示，PDF 不含印刷出血。**

点击画布上方的「添加文字」，在检查器里输入内容、预览字体、调整字号和颜色，也可设置加粗和斜体。内置 24 款中英日字体，包括标题、图注和手写风格。文字会随工程保存并导出到 PDF。

默认按 **300 DPI** 检查源图。目标值只影响提醒，样书 PDF 仍按最高约 300 DPI 输出。DPI 可以提示放大后像素是否够用，无法判断照片本身的对焦或噪点。

[操作指南](Docs/Guide.md) 介绍 DPI 计算示例、手势、快捷键、重新链接和工程分享。

## Docker 启动

使用 Docker Engine 和 Docker Compose v2 启动本地服务，无需在宿主机安装 Node.js。首次构建需要联网下载基础镜像和依赖；运行时不依赖云服务。以下以 Windows 上的 **WSL2 Ubuntu 终端**为例。

进入仓库根目录（例如 `cd "$(wslpath 'D:\code\PageSpace')"`，请替换为实际位置），执行：

```bash
mkdir -p data/{originals,edits,fonts,projects,exports}
docker compose up --build
```

保持终端打开，待显示「页间已就绪」，在 Windows 用 Edge 或 Chrome 打开 **[http://localhost:8080](http://localhost:8080)**。点击「打开示例样书」即可用四张生成的照片试排、裁切和导出，无需个人图库。已有素材时可从左上角工程菜单打开示例。

`Ctrl+C` 停止服务。也可用 `docker compose up -d --build` 在后台启动、`docker compose down` 停止；**WSL 本身必须保持运行**。如果关闭最后一个 WSL 终端后服务停止，重新打开 Ubuntu 并使用前台命令。启动异常时用 `docker compose ps`、`docker compose logs pagespace` 检查状态。

### 照片、字体和输出目录

| 默认位置（相对于仓库） | 环境变量 | 用途 |
| --- | --- | --- |
| `data/originals` | `ORIGINALS_DIR` | 只读原片，可含 `3部` 等一级分组 |
| `data/edits` | `EDITS_DIR` | 只读精修图，同名不同扩展名也可匹配 |
| `data/fonts` | `FONTS_DIR` | 只读自定义字体，支持解压后的 TTF、OTF 及子目录 |
| `data/projects` | `PROJECTS_DIR` | 读写 `.photobook` 工程与自动保存副本 |
| `data/exports` | `EXPORTS_DIR` | 写入样书 PDF，同名自动编号 |

将有权使用的字体包解压到 `data/fonts`，选中文字后点「刷新字体」，即可从「自定义」分组选择，无需重建容器。新增的 21 款内置字体通过 `@expo-google-fonts` 随镜像构建下载，字体授权文件保存在容器的 `/app/fonts`；使用时无需联网。

不必复制已有照片。在仓库根目录把 [.env.example](.env.example) 复制为 `.env`，改成 **WSL 能访问的路径**。例如把 `D:\Photography` 的子目录挂载进容器：

```dotenv
ORIGINALS_DIR=/mnt/d/Photography/Originals
EDITS_DIR=/mnt/d/Photography/Retouched
FONTS_DIR=/mnt/d/Photography/Fonts
PROJECTS_DIR=/mnt/d/Photography/Projects
EXPORTS_DIR=/mnt/d/Photography/Exports
PAGESPACE_PORT=8080
```

请先创建所需目录，确保容器用户（UID 1000）可以读取照片并写入工程和导出目录。更改 `.env` 后重新执行 `docker compose up --build`。网页中的目录选择器只能进入挂载目录内的子文件夹，不能任意浏览 Windows 磁盘。切换挂载会改变原有工程能看到的照片，建议为不同图库使用独立的工程目录。

没有 Compose 插件时，在仓库根目录创建上述默认目录后，可直接使用 Docker（以下命令不读取 `.env`）：

```bash
docker build -t pagespace-web .
docker run --rm --init -p 127.0.0.1:8080:8080 \
  -v "$PWD/data/originals:/data/originals:ro" \
  -v "$PWD/data/edits:/data/edits:ro" \
  -v "$PWD/data/fonts:/data/fonts:ro" \
  -v "$PWD/data/projects:/data/projects" \
  -v "$PWD/data/exports:/data/exports" pagespace-web
```

Web 版仅供本机使用，不提供账户或多人权限管理。请保留回环地址绑定，不要将服务发布到公网。工程和 PDF 保存在挂载目录，重建或删除容器不会删除它们。跨设备移交、快捷键和照片复查见[操作指南](Docs/Guide.md)。

## 测试

在仓库根目录运行以下命令。测试镜像在临时目录生成照片，验证 HEIC、EXIF、工程冲突、换图、排版、字体、DPI 和 PDF 的实际页数、尺寸及渲染内容，不挂载本机图库。

```bash
docker build --target test --progress=plain .
```

## 数据与隐私

- 应用只读访问挂载的照片和字体，源文件留在原位置。
- 完整的 `.photobook` 是 JSON 工程，可包含容器目录路径、目录中的其他文件名和文件属性。分享前请检查其中的信息。
- “导出无路径工程副本”会移除目录路径、未用素材记录、文件大小、时间戳和文件系统编号。**已用照片的文件名仍会保留**，用于重新链接。副本不包含照片像素。
- 两种工程都不能代替原片备份。公开提交前请检查暂存区，避免提交本地配置、样书、照片和自定义字体。

## 源码导航

| 位置 | 职责 |
| --- | --- |
| [web/shared](web/shared) | Web 前后端共享的 V1 工程格式、毫米坐标、取景、素材匹配和 DPI 规则 |
| [web/frontend](web/frontend) · [web/backend](web/backend) | React / Konva 工作区，Fastify / WebSocket 文件服务和 Sharp / PDFKit 导出 |
| [web/tests](web/tests) · [Dockerfile](Dockerfile) · [compose.yaml](compose.yaml) | Linux 容器测试、构建和挂载配置 |
