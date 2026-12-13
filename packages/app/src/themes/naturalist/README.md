# 博物手稿主题包（Naturalist Manuscript · `naturalist`）

> **包标识**：`naturalist`（`data-theme-pack="naturalist"`）  
> **锁定基调**：浅色羊皮纸（`forcedTheme: 'light'`，`<meta name="theme-color" content="#f7f0de">`），禁用默认彩色 Aura 光晕层。  
> **面板呼出**：`sheetPresentation: 'top-drop'`（Session Setting 与 Session Prompt 均从顶端 banner 下拉）。

---

## 1. 视觉准则（单平面零拟物）

整页仅保留三类视觉元素，全部处于同一平面图层维度：
1. **暖旧羊皮纸底面**：主底 `#F7F0DE`、折页代码底 `#F1E9D4`、观察匣压暗底 `#EBE2CC`。
2. **细线钢笔几何印记（`sigils.tsx`）**：纯 `currentColor` 2D 单线几何纹，无立体阴影与拟物高光。
3. **透明压花植物贴片**：通过 `mix-blend-mode: multiply` 贴合于用户紧凑气泡角位，不随内容拉伸畸变。

---

## 2. 静态素材与槽位映射

| 路径 / 模块 | 用途 |
|---|---|
| `public/themes/naturalist/header_snakes_only.webp` | 去边框透明底双蛇与罗盘插画（仅罗盘圆面不透明以自然压断顶部双线；用于除 Home 外全部板块顶栏，手机端罗盘居中衔接前摄挖孔） |
| `public/themes/naturalist/leaf_branch_cutout.png` | 用户气泡左上角压花枝叶透明抠图 |
| `public/themes/naturalist/leaf_sprig_cutout.png` | 用户气泡右下角细枝透明抠图 |
| `src/themes/naturalist/sigils.tsx` | 14 枚槽位 SVG 印记（45° 衬线返回箭、手绘八芒星新建、叠纸角、折叠地图、齿轮、竖线菱形 Prompt、手盖印章圈、单线曲别针、钢笔尖发送、几何停止、菱形折页 `◇/◈`、星芒扩张 `⌜ ⌝ ✦`、卷纸便签）+ 手绘双游丝贝塞尔 Taxon 下划线 |
| `src/themes/naturalist/naturalist.css` | 四层 Z 轴解耦结构（羊皮纸底图 → 去边框双蛇头图 → `.app-main::after` 固定几何 9-slice 内凹双线 SVG 视口边框 → 基于边框变量推导的角槽与信息栏）、矿物与植物颜料 Markdown / `.hljs` 语法高亮、9-slice 内凹双线观察匣、卷纸折叠便签、带端头圆点羽毛笔墨水栏 |

---

## 3. 矿物与植物颜料色典（Markdown & Code）

- **正文与标题**：正文 `#383026` · 标题 `#261F17` · 链接 `#4B6478`（普鲁士灰蓝）· 行内代码 `#6E3E31`（赭石）· 高亮 `rgba(198,169,98,0.25)`
- **代码高亮（`.hljs-*`）**：
  - 关键字：`#8F4236`（朱砂）
  - 函数：`#3E5C73`（普鲁士灰蓝）
  - 类型 / 类名：`#6A4B63`（暗梅墨）
  - 字符串：`#4F684B`（腊叶绿）
  - 数字 / 常量：`#8A602B`（熟赭）
  - 属性 / 参数：`#3D6864`（石绿灰）
  - 运算符：`#7A6E5D`（铅灰）
  - 注释：`#8C806D`（淡铅笔斜体）
- **Prompt 印章圈**：常规有内容 `#546F84` · 未读修订 `#9E4E42`

---

## 4. 如何整包剥离或替换

1. 删除 `packages/app/src/themes/naturalist/` 与 `packages/app/public/themes/naturalist/`；
2. 从 `packages/app/src/themes/registry.ts` 移除 `NATURALIST_THEME_PACK` 注册项（及 `index.html` 中 3 行预绘色值判断）。

不涉及任何业务组件修改，默认亮/暗模式与其他主题包自动回落不受影响。
