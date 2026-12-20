# 厨房大师 · 中餐厅

一款适配手机和桌面浏览器的中餐厅经营游戏。接待顾客、采购食材、管理灶台和菜单，在营业结束时结算店铺余额。

## 网页游玩

部署完成后可直接打开：<https://jerrychen-mcgill.github.io/KitchenMasterMobile/>

浏览器版会将个人最高余额保存在当前浏览器。小游戏容器继续使用平台排行榜和 Storage。

## 本地运行

```sh
npm ci
npm run dev
```

构建静态网页：

```sh
npm run build:pages
```

推送到 `main` 后，GitHub Actions 会构建 `dist/` 并发布到 GitHub Pages。
