# KUDA 快马海外仓 · 2027 收费标准

[客户页面](https://yongwarehouse.com/) · [人民币参考报价](https://yongwarehouse.com/?currency=CNY) · [价格管理](https://yongwarehouse.com/admin)

## 修改正式价格

管理员在 /admin 登录，选择出库、仓储、增值服务或页面内容。价格按马币元填写，重量填克，库龄填累计天数。核对预览和本次更改后选择「保存并发布」。客户刷新、切回标签页或页面自动检查时获取新价格，自动检查间隔为一分钟。客户的订单数量与库存数据只参与本地计算。

「历史版本」按马来西亚时间记录改动。恢复旧版本会创建一份新记录，保留原始历史。遇到版本冲突请核对最新版本后重填。修改管理员密码后所有已登录设备需要重新登录。

收费说明每行一条，可用 `{重量上限}` 关联 L 级上限，用 `{免费天数}` 关联免仓天数。公告留空则隐藏。客户页与后台共用 `public/config.js` 的字段校验与预览规则。文件内默认值只用于初始化和测试，修改文件不会覆盖已发布价格。

## 运行方式

项目使用原生网页、Vercel Node.js Functions 和本项目的私有 Vercel Blob。公开接口仅返回当前费率、版本与时间。管理接口使用服务器会话、同源请求检查和条件写入。价格历史、加盐密码摘要和会话摘要经加密后保存。部署与预览使用独立密钥和对象路径。

Vercel 连接自动提供存储凭据。服务器需要每个环境各自的 `KUDA_STORE_SECRET`（32 个随机字节的 base64url 编码）和 `KUDA_INITIAL_PASSWORD`（首次登录密码）。不要在代码中填写凭据，不要直接覆盖存储密钥。已有凭据记录后，初始密码变量不会重设管理员密码。发布前须保持存储连接和原环境密钥有效。

## 本地开发

使用 Node.js 22 或更高版本。以下命令会提示输入仅供本机使用的测试密码，至少 12 个字符。开发服务器只监听回环地址，数据保存在 Git 忽略的 `.local` 目录中，独立于线上环境。

```sh
npm ci
npm test
read -r -s -p '本地测试密码 ' KUDA_INITIAL_PASSWORD
export KUDA_INITIAL_PASSWORD
npm start
```

浏览器验收需要 Python 3.10 以上、Python Playwright、Chromium 和 Poppler 的 pdftotext。另开终端，使用相同的本机测试密码。

```sh
python3 tests/browser.py http://127.0.0.1:3100/ --artifacts ../qa
python3 tests/currency.py http://127.0.0.1:3100/
read -r -s -p '本地测试密码 ' KUDA_TEST_PASSWORD
export KUDA_TEST_PASSWORD
python3 tests/admin.py http://127.0.0.1:3100/
```

最后一项会在本机新增发布和恢复记录。前两项的预期结果沿用 2027 初始费率。

## 人民币换算

默认显示马币，可切换人民币并自行调整参考汇率。切换会保留订单和当前页的汇率，刷新时恢复默认汇率。人民币按马币合计直接折算，单价和分项独立保留两位小数，可能存在尾差。

内置汇率在 `public/pricing.js` 的 `CNY_REFERENCE` 中。更新时取[欧洲央行每日欧元参考汇率](https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml)的 CNY 除以 MYR，保留四位小数并更新日期。页面不连接外部汇率服务。
