# 美术源文件

这里放原始的高清美术文件。构建时不会打包进网站，只用来导出网页实际用到的尺寸。

| 目录 | 内容 |
| --- | --- |
| `brand/` | 店铺品牌：玩神电竞 logo 原图（1080 × 1080） |

## 美术资源放在哪里

| 位置 | 放什么 | 注意 |
| --- | --- | --- |
| `design/<分类>/` | 原图、设计稿等高清源文件 | 不打包进网站，体积可以大 |
| `public/brand/` | 从 logo 导出的网页用图 | 文件名固定，页面直接引用 |
| `public/products/<玩法编号>/` | 商品海报和缩略图，例如 `01.webp`、`01-thumb.webp` | 路径已写进数据库，**不要改名或挪位置** |
| `public/vip/` | VIP 权益说明图 | 商城预约弹窗直接引用 |
| `docs/screenshots/` | 文档里的页面截图 | |
| `docs/changes/<日期-主题>/img/` | 改动记录的改前改后截图 | |

新增一类美术资源时：原图放 `design/<分类>/`，导出的网页用图放 `public/<分类>/`，并在本表补一行。

## 品牌图导出

`public/brand/` 下的文件由 `design/brand/wanshen-esports.png` 导出：

| 文件 | 尺寸 | 用在 |
| --- | --- | --- |
| `logo.jpg` | 512 × 512，完整插画 | 后台登录页 |
| `apple-touch-icon.png` | 180 × 180，完整插画 | 手机添加到主屏幕的图标 |
| `avatar.jpg` | 256 × 256，人物脸部 | 后台左上角、商城首页左上角 |
| `favicon.png` | 64 × 64，人物脸部 | 浏览器标签页图标 |

小尺寸只取人物脸部，因为完整插画缩到几十像素后看不清。换 logo 时，在 Mac 上用系统自带的 `sips` 重新导出（在项目根目录执行）：

```bash
src=design/brand/wanshen-esports.png
sips -Z 512 "$src" -s format jpeg -s formatOptions 85 --out public/brand/logo.jpg
sips -Z 180 "$src" --out public/brand/apple-touch-icon.png
sips -c 370 370 --cropOffset 262 305 "$src" --out /tmp/mark.png
sips -Z 256 /tmp/mark.png -s format jpeg -s formatOptions 85 --out public/brand/avatar.jpg
sips -Z 64 /tmp/mark.png --out public/brand/favicon.png
```

`--cropOffset` 的两个数是脸部裁剪框左上角的纵、横坐标，换了原图要重新量。
