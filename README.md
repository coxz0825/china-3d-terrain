# 华夏山川 · 中国 3D 地形图

**在线访问：<https://coxz0825.github.io/china-3d-terrain/>**

以真实地形高程为骨架、以开放地图为底图的中国 3D 地形图。它支持垂直夸张拉伸、水平与垂直两套比例尺、山峰/山脉/河流/湖泊高程标注，以及按中文村名或拼音直达 91 万多个居民点的村级定位。

![华夏山川 · 中国 3D 地形图](docs/screenshots/overview.jpg)

> 3D 地形由 MapLibre GL JS + Terrarium DEM 实时渲染；全部数据为静态文件，无后端、无 API Key，由 GitHub Actions 自动发布到 GitHub Pages。

---

## 功能

- **真实 3D 地形**：MapLibre GL JS v6 + Mapzen / AWS Open Data Terrarium DEM（最大缩放 15，约 30 米级源数据），支持俯仰、旋转和真实垂直夸张。
- **可拉伸**：0.5×–8× 高程拉伸，`1×` 为真实比例。拉伸只改变高程，不改变水平地面比例尺。
- **两套比例尺**：
  - 水平：公制 + 英制双比例尺，随纬度/缩放实时计算，并给出名义 `1:N` 与视野的东西/南北跨度。
  - 垂直：显示垂直标尺、垂直比例 `1:N ÷ 拉伸倍数`，并给出实时地面高程。
- **山川与高度属性**：
  - 51 座精选山峰（珠穆朗玛峰 8,848.86 m、乔戈里峰、贡嘎山、玉山等）；
  - 4,793 座 GeoNames 补充山峰，总计 4,844 座；
  - 30 条山脉、31 组河流水系（59 个河段）、19 个湖泊；
  - 点击任意山体、河流或湖泊，可查看高度、长度、流域面积、源头/河口、年均流量等属性。
- **村级定位**：917,351 个 GeoNames 居民点，其中 873,216 个带中文名；中文名或拼音开头匹配，按需加载分片索引，点击结果飞到村点并显示记录高程和实时 DEM。
- **图层管理**：卫星影像 / 标准地图切换，地形晕渲、行政边界、山峰山脉、河流湖泊、城镇村庄、省域名称开关。
- **响应式界面**：桌面玻璃质感面板、手机底部拉伸条和可展开的比例尺/图层/搜索面板。
- **指北针**：桌面顶部指北针随地图旋转，点击即可恢复正北朝上。
- **可刷新与分享**：视角写入 URL hash，刷新页面后保持当前相机位置；`Ctrl/Cmd + K` 聚焦搜索，`Esc` 收起搜索结果或弹层。

### 更多画面

| 珠峰 · 4× 拉伸 | 村级检索 · 小赵庄 |
| --- | --- |
| ![珠峰 4 倍拉伸](docs/screenshots/everest.jpg) | ![村级检索](docs/screenshots/search.jpg) |

| 手机总览 | 手机比例尺面板 |
| --- | --- |
| ![手机总览](docs/screenshots/mobile.jpg) | ![手机比例尺面板](docs/screenshots/mobile-scale.jpg) |

---

## 比例尺是怎么算的

实现位于 [`src/scale.js`](src/scale.js)，界面读数全部由当前相机状态实时推导：

1. **水平比例尺**：在视图中心纬度上取对称的两条经线（±0.25°），用 `map.project()` 计算它们的像素距离，再除以两点的 haversine 地面距离，得到真实的 `metersPerPixel`。公制、英制比例尺都从同一数值推导。
2. **名义 `1:N`**：按 96 DPI 的 CSS 像素换算（1 CSS px = 1/96 inch），仅用于阅读参考；透视、俯仰和旋转会让屏幕观感变化。
3. **视野东西/南北跨度**：由当前 `getBounds()` 的经纬度边界与实际地面距离计算，并在移动/缩放时刷新。
4. **垂直比例**：`垂直 1:N = 水平 1:N ÷ 高程拉伸倍数`。
5. **垂直标尺**：按“当前垂直比例下屏幕像素对应的真实高度”选取 1/2/5 × 10ⁿ 的整刻度，随缩放与拉伸实时更新。
6. **点位高程**：使用 `queryTerrainElevation()` 读取真实 DEM 高程，再除以当前拉伸倍数；界面显示的始终是真实海拔，而不是夸张后的显示值。

> 水平比例尺以视图中心纬度为基准；Web 墨卡托投影在不同纬度上比例会变化，比例尺读数已按当前中心纬度修正。

---

## 数据

| 图层 | 数量 | 来源 |
| --- | ---: | --- |
| 居民点（村/自然村/乡镇等） | 917,351（中文名 873,216） | [GeoNames](https://www.geonames.org/) CN / TW / HK / MO，CC BY 4.0 |
| 精选山峰 | 51 | 政府网站、百科条目等公开资料校核 |
| GeoNames 山峰 | 4,793 | GeoNames |
| 山脉 | 30 | 公开地理资料整理 |
| 河流 | 59 河段 / 31 组水系 | [Natural Earth](https://www.naturalearthdata.com/) 1:10m 河流中心线 + 公开资料整理属性 |
| 湖泊 | 19 | Natural Earth 1:10m 湖泊 + 公开资料整理湖面高程 |
| 省级边界 | 34 | [阿里云 DataV](https://datav.aliyun.com/portal/school/atlas/area_selector) |
| 地市/区县边界 | 475 | 阿里云 DataV |
| 行政中心/地级市中文名对照 | — | [modood/Administrative-divisions-of-China](https://github.com/modood/Administrative-divisions-of-China) |
| 高程 | Terrarium DEM，最大 z15 | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)，Mapzen / AWS Open Data |
| 卫星影像 | — | [Esri World Imagery](https://www.esri.com/) |
| 街道底图 | — | [OpenStreetMap](https://www.openstreetmap.org/copyright) |

- 村名拼音由 [`pinyin-pro`](https://github.com/zh-lx/pinyin-pro) 从展示的中文名重新生成，所以按拼音搜索时与列表里的中文名保持一致；搜索分片按拼音首字母划分，中文查询通常只需加载一个分片（多音字最多两个）。
- 居民点使用 PMTiles 矢量瓦片（`public/data/settlements.pmtiles`，约 45 MB）：z2–z9 只放行政驻地，保证全国总览不出现 1.4 万个乡镇圆点造成的“麻点”；z10–z11 放入全部 91.7 万居民点，由 MapLibre 过度缩放显示到村级细节。
- 搜索索引为 27 个分片 + 首字映射，原始约 54.5 MB，gzip 后约 16.7 MB；页面初始只加载很小的元数据和首字映射，输入时才按需加载对应分片。

### 数据边界与精度说明

- **村级地址**：本项目能定位到 GeoNames 中的居民点/自然村坐标，但 GeoNames 不是中国民政部门公布的行政村名录，坐标也属于通用地名库精度，不能替代法定地址、门牌或测绘成果。
- **山峰高程**：精选高峰采用常见公开数值（例如珠穆朗玛峰 8,848.86 m 为 2020 年中尼联合公布的雪面高程）；其他 GeoNames 山峰由其高程字段提供，可能与最新测量值有数米到数十米差异。
- **DEM**：30 米级 DEM 不可能分辨村落内部微地形，也会低估陡峭峰顶；弹窗里的“地形 DEM”与“海拔/记录高程”分开展示，便于区分。
- **边界与审图**：行政边界来自阿里云 DataV，仅用于位置参照。本图不是官方标准地图，也不构成权威边界或行政区划依据；**公开出版、传播或用于行政管理前，请按当地法律法规履行地图审核程序**。
- 公共瓦片服务（Esri、OSM、AWS）不提供 SLA；如面向大规模访问，请替换为符合各自使用条款的商业或自建服务。

---

## 技术架构

```
index.html             页面结构与说明弹窗
src/
  main.js              地图初始化、图层顺序、交互与状态
  config.js            底图/高程源、初始视角与图层分组
  search.js            本地分片搜索（中文开头 / 拼音开头 + 精选地标子串）
  scale.js             水平/垂直比例尺、视野跨度
  popups.js            地图与搜索弹窗 HTML
  utils.js             格式化、haversine、拼音/名称规范化
  style.css            桌面 + 移动端界面
scripts/
  build-search.mjs     GeoNames -> 分片搜索索引 + lookups
  build-overlays.mjs   边界、山峰、山脉、河流、湖泊、精选搜索数据
  build-tiles.mjs      居民点 -> MBTiles -> PMTiles（z2–z11）
  lib/                 共享数据加载与人工校核内容
public/data/           已生成的静态数据（随仓库提交）
public/.nojekyll       GitHub Pages 配置
.github/workflows/     Pages 自动部署
```

- **渲染**：MapLibre GL JS v6。由于其 worker 不能由普通打包器自动解析，`main.js` 通过 Vite 的 `?worker&url` 导入 `maplibre-gl-worker.mjs` 并调用 `setWorkerUrl()`。
- **3D**：`terrain-dem` 为 Terrarium 瓦片；`hillshade` 叠加地形晕渲；地形、边界、河流跟随真实地形起伏。
- **PMTiles**：浏览器通过 `pmtiles` 协议对单个 `.pmtiles` 文件发起 Range 请求。GitHub Pages 支持 Range，因此可在无后端条件下按瓦片加载。
- **注记**：使用 OpenFreeMap 的 Noto 字形 PBF，并设置 `localIdeographFontFamily` 使用本机中文字体渲染汉字；默认隐藏省域名称，点亮“省域名称”开关后显示。
- **无后端**：没有服务器、数据库、密钥或构建时 API；静态站点即全部能力。

---

## 本地运行

环境要求：Node.js 22+（推荐 24）、npm，以及支持 WebGL 2 的现代浏览器（Chrome、Edge、Firefox 或 Safari）。页面运行时需要联网加载公共底图、高程瓦片与字形。

```bash
npm ci
npm run dev        # http://127.0.0.1:5173/
npm run build      # 生成 dist/
npm run preview    # http://127.0.0.1:4173/
```

## 自动部署

把 `main` 分支推送到 GitHub 后，[`.github/workflows/pages.yml`](.github/workflows/pages.yml) 会：

1. `npm ci` 安装依赖；
2. `npm run build` 生成静态站点；
3. 上传制品并通过 `actions/deploy-pages` 发布。

仓库的 Pages 设置需为 **Source: GitHub Actions**。在线地址：<https://coxz0825.github.io/china-3d-terrain/>。

## 重新生成数据

仓库已包含全部生成好的数据，直接部署即可，**无需重新构建数据**。如要自行更新：

1. 准备 GeoNames 源文件（ZIP 解压后放在 `.cache/geonames/`）：
   - `CN.zip`、`TW.zip`、`HK.zip`、`MO.zip` 来自 <https://download.geonames.org/export/dump/>。
2. 准备地级市中文名对照：将 [modood/Administrative-divisions-of-China](https://github.com/modood/Administrative-divisions-of-China) 的 `dist/cities.json` 放到 `.cache/extra/cities.json`。
3. 准备 Natural Earth 文件到 `.cache/ne/`：
   - `ne_10m_rivers_lake_centerlines.geojson`
   - `ne_10m_lakes.geojson`
   （来自 <https://github.com/nvkelso/natural-earth-vector/tree/master/geojson>）。
4. 准备 `pmtiles` CLI。Windows 可将 [go-pmtiles](https://github.com/protomaps/go-pmtiles/releases) 的 `pmtiles.exe` 放到 `.cache/tools/pmtiles/pmtiles.exe`；其他系统修改 `scripts/build-tiles.mjs` 顶部的 `PMTILES_CLI` 路径。
5. 执行：

```bash
npm run data:build
```

脚本会依次生成搜索分片、地图叠加数据（DataV 边界会自动下载并缓存在 `.cache/datav/`）和居民点 PMTiles。之后重新 `npm run build` 即可。

> DataV 的 710000（台湾）没有 `_full` 地市文件，因此 33 个省级单位的 `_full` 文件被合并为地市/区县边界，台湾保留省级边界。人工校核的山峰、山脉、河流与湖泊属性集中在 [`scripts/lib/geo-content.mjs`](scripts/lib/geo-content.mjs)，可直接校对后再重建。

## 许可与致谢

- 本项目代码以 [MIT License](LICENSE) 发布。
- 数据与底图分别遵循其原始许可：GeoNames（CC BY 4.0）、Natural Earth（公有领域）、OpenStreetMap（ODbL，© OpenStreetMap contributors）、Esri World Imagery、Mapzen / AWS Open Data Terrain Tiles、阿里云 DataV、Administrative-divisions-of-China、pinyin-pro。
- 地图渲染：[MapLibre GL JS](https://maplibre.org/)；PMTiles 编解码：[Protomaps PMTiles](https://github.com/protomaps/PMTiles)；字形：[OpenFreeMap](https://openfreemap.org/)。
- 本项目与上述数据提供方无关联。地图数据与高程可能存在误差，请以官方测绘成果和地名管理部门发布的信息为准。
