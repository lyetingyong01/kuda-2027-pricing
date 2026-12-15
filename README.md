# KUDA 快马海外仓 · 2027 年收费标准

客户使用浏览器查看价目、估算多组出库订单和仓储费用，复制或打印报价。网站不保存、不上传输入数据，仅加载同源静态文件。

## 修改价格

费率集中在 `public/pricing.js`。金额使用整数分，例如 RM0.60 填 60。

- `WEIGHTS` 对应按包裹计收的基础费和展示的重量区间。
- `PACKS` 对应单选包材附加费。气泡膜、气泡柱已含快递袋。
- `SERVICES` 对应每件增值服务费。
- `TIERS` 对应分段仓储费。以已有库龄的下一天为起点，累计未来继续存放期间的费用，最后四舍五入到分。

页面价目表、计费器、复制及打印共用上述数据。调整价格后同步检查测试中的预期金额、页脚及免费政策文案。

## 开发和验证

无需构建或安装网站依赖。在仓库根目录启动静态服务器，再打开 http://127.0.0.1:3000/ 。

```sh
python3 -m http.server 3000 --directory public --bind 127.0.0.1
```

使用 Node.js 22 及以上运行计算测试。浏览器用例需要 Python 3.10 及以上、Playwright、系统 Chromium 和 Poppler 的 pdftotext。

```sh
node --test tests/pricing.mjs
python3 tests/browser.py http://127.0.0.1:3000/ --artifacts ../qa
```

## 发布

使用 Vercel 项目 `kuda-2027-pricing`，框架为 Other，静态输出目录为 `public`。根目录的 `vercel.json` 声明安全响应头。主域名和 www 的跳转由 Vercel 项目域名设置管理，避免应用层和域名层双向跳转。部署后可将浏览器用例的 URL 换为生产网址再次验证。
