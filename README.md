# OneClick 常备

[v0.3 家庭协作启动与部署说明](docs/phase-three.md) · 本机测试地址 http://127.0.0.1:4317

淘宝与天猫家庭补货助手。v0.2 支持 [CSV 导入、库存与采购清单](docs/phase-two.md)、演示、本机手动补录、实验性订单页读取、按购买日期预测和商品跳转。真实订单由用户在平台确认与支付。

## 开发

使用 Node.js 24 和 npm。在仓库根目录执行 npm ci 和 npm run check。后者编译严格模式 TypeScript，执行 Node 测试、脚本语法和 Prettier 检查。用 npm exec -- prettier --write src tests app.js logic.js index.html 统一格式。新增业务逻辑放在 src，修改后运行 npm run build 并一并提交生成的 orders.js。旧弹窗和扫描器暂保留 JavaScript。所有缺陷修复附合成回归样例。

## 试用

将 manifest.json、index.html、app.js、logic.js、orders.js、template.csv 放在同一独立目录，在 chrome://extensions 开启开发者模式并加载该目录。打开弹窗体验演示。打开手动补录，输入名称、完整商品详情链接和日期。保存后切换到本机记录。浏览器直接打开 HTML 只能临时预览。

每个浏览器配置文件只用于一个来源账号。旧版本记录没有订单号，重新读取可能重复，请先核对。CSV 可更新同一订单行的退款状态。网页读取不自动追溯退款。卸载或清空会丢失本机数据。勿将订单、凭证、访谈原文放入版本库。

## 跟踪

[阶段一验收](docs/phase-one.md) · [单人进度](SOLO_PLAN.md) · [产品规划](ROADMAP.md)

