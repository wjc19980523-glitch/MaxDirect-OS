# MaxDirect OS

MaxDirect OS 用于二手电脑的采购入库、整备和销售。每台设备可以按批次追溯到原始卖家清单、各道工序的经手人、用时和返工记录。

## 电商平台

[下载电商演示包](./交付/2026-12-04/MaxDirect-OS-returns-demo.zip?raw=1)。解压后打开 `MaxDirect-OS.html`，以老板身份从首页或侧栏进入「电商平台」。在「商品与库存」选一台待关联设备，关联 SKU 并模拟下单。回到「运营总览」，点「待发货订单」找到该单，填写测试运单号后可在「已发货订单」中核对。三个演练渠道共用每台设备的可售数量。

「电商平台 → 退货收货」显示待收货清单，支持扫码枪和键盘输入。点「试收一笔模拟退货」进入独立演示工作区。Shopify 模拟退货单已按原销售明细找到 Dell Latitude 5420（AU-1001）。扫设备标签或输入 `MD-DEMO-5420` 并按回车，即可把原设备从已售状态送回首次入库的「收货仓」待检测。点「查看设备履历」可核对采购、出库和退回记录。演示保留原单 AUD 450.00 和退款记录 AUD 420.00。此版本的退货来源是本地模拟，实店自动同步及财务结算留待后续接入。

渠道条款位于「设置 → 退货规则」，已保存的 Shopify、Amazon AU 和 eBay AU 草案沿用原工作区数据。

模块将商品和订单作为独立工作清单，按来源渠道和履约状态处理订单。导航及数据表沿用工作台的 Quasar 组件。工作流程参考 [eBay 澳洲卖家中心](https://www.ebay.com.au/sellercentre/seller-hub)、[Shopify 订单筛选](https://help.shopify.com/en/manual/fulfillment/managing-orders/viewing-orders/filtering-orders) 和 [Amazon 订单管理](https://sell.amazon.com/blog/amazon-order-management)。

注册自己的 [Shopify 开发店](https://shopify.dev/docs/apps/build/stores/development-stores) 后，可以用同一工作台验证真实接口。包内的 `Getting-started.txt` 说明了如何安装自有应用、在本机填写凭据、读取测试商品和订单。真实 Amazon、eBay 店铺还需要满足 [Marketplace Connect 的开通条件](https://help.shopify.com/en/manual/online-sales-channels/marketplaces/marketplace-connect/requirements)。

## 下载试用

[下载 MaxDirect OS 测试包](./交付/2026-12-04/MaxDirect-OS-returns-demo.zip?raw=1)，解压后按「Getting-started.txt」操作。包内包含独立的电商平台模块及 6 份虚构交易的 PDF、Excel 和照片，可用于测试清单识别。

- **离线试用**：直接打开包内的「MaxDirect-OS.html」，即可体验仓储、作业中心、老板待办和报表。
- **使用智能助手**：安装 Node.js 22 或更高版本。Windows 用户双击包内的「Start-MaxDirect.cmd」，然后打开本机工作台。在「设置 → API Key」配置自己的服务商密钥，即可试用卖家清单识别和网店订单导入。[打开本机工作台](http://127.0.0.1:8766/)
- **结束测试**：以老板身份进入「设置 → 清除测试数据」。可以勾选批次清理，也可以输入「清空」重置整个测试工作区。重置会保留 AI 服务配置。

业务数据保存在当前浏览器中。同一轮测试请使用同一个浏览器和入口。直接打开 HTML 与通过本机服务访问各自使用独立的存储空间。

## 从源码运行

克隆仓库后，在仓库根目录执行以下命令即可启动已经构建好的版本。

```sh
node 原型源码/manifest-server.mjs
```

浏览器访问 [本机工作台](http://127.0.0.1:8766/)。本机服务只监听回环地址。

修改源码后可以在「原型源码」目录安装锁定的依赖、运行测试并重新生成根目录下的单文件工作台。

```sh
cd 原型源码
npm ci
npm test
npm run build
```
