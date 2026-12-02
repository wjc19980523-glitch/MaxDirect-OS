# Gemini 与 OpenAI GPT

老板打开「设置 → API Key」，可分别配置 Google Gemini 和 OpenAI GPT。切换配置标签只查看或编辑这一家的密钥及模型，不会切换正在使用的 AI 服务。

使用 GPT：

1. 进入「OpenAI GPT」标签，填写 OpenAI API Key。
2. 从下拉框选择 GPT-6.2 Sol（新配置默认）、GPT-6.2 Astra 或 GPT-5.4 mini；也可以选择「手动输入其他模型」。已有保存的模型继续保留，切换模型后请测试连接并保存。自定义模型需支持结构化输出，清单图片和 PDF 还需要支持视觉。
3. 点击「保存并启用 GPT」。系统先用当前填写的密钥和模型验证连接，通过后保存并切换，智能助手与清单识别立即使用 OpenAI。已经启用时，修改配置使用「验证并保存」。
4. 也可单独点击「测试 GPT 连接」；单独测试不会保存或切换。页面顶部显示实际启用的服务商，表单显示「正在配置」的服务商，没有可用密钥时显示「AI 尚未启用」。

原 Gemini 配置保留，可随时切回。两家的密钥独立保存；空输入保留原密钥，填写新值后保存则替换。切换配置标签不会启用，需点击对应的保存并启用按钮；移除当前密钥会停用对应功能，不会自动改用另一家服务。失败也不会悄悄把资料发给另一家。

连接失败会区分网络、DNS、证书、密钥、额度、模型权限、非 JSON 响应和清单结构问题，并标明服务商。上游原始错误文字不直接显示，避免泄露密钥。测试使用固定的小型测试清单，不发送真实业务资料。

## 本机保存

原 `%LOCALAPPDATA%\RefurbFactoryOS\gemini-settings.json` 格式和路径保持兼容。OpenAI 保存到同目录的 `openai-settings.json`，当前选择保存到 `ai-provider.json`。三个配置文件都在工作目录之外；不打包真实密钥。浏览器只显示密钥末四位，不持久保存密钥。

也可用 `OPENAI_API_KEY` 和 `OPENAI_MODEL` 环境变量初始化 OpenAI 配置，然后在页面启用它。已有页面配置优先，主动移除密钥后不会恢复环境变量里的旧密钥。默认服务商仍为 Gemini，避免改变既有配置。

界面沿用现有 Quasar 标签、按钮和表单。已查询本机 Design Hub，未引入新的 UI 框架。

## 接口与文件

OpenAI 使用官方 [Responses API](https://developers.openai.com/api/docs/quickstart)、[结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs)与[文件输入](https://developers.openai.com/api/docs/guides/file-inputs)。型号依据官方 [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)、[GPT-6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra)和 [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini)。请求从本机服务发出，使用 `store:false`。Gemini 保持原来的 Interactions 接口。

图片使用图像输入，PDF 使用文件输入。XLSX/CSV 继续在浏览器解析所选工作表，将文本发送给所选服务商。旧版 XLS 通过文件输入发送给 OpenAI；该接口最多处理每张表前 1000 行，页面会提醒较长清单先转为 XLSX。已有 8 MB 限制及老板核对入库流程保持不变。

助手回答及清单识别结果记录实际使用的服务商和模型。每次请求绑定页面显示的服务商，避免另一窗口切换默认服务商时，把资料发送到未显示的服务商。重新打开页面或加载 API 设置后，页面同步最新选择。

查询口径、权限和来源详情沿用 [智能助手说明](./智能助手说明.md)。当前仍是本机演示系统的老板身份入口，不等同正式多人登录认证。

## 启动与交付

运行 `node .\原型源码\build.cjs` 重建 HTML；运行 `node .\原型源码\manifest-server.mjs` 启动本机服务。更新已有服务后需重启 Node 服务并刷新页面；只更改密钥、模型和当前服务商则无需重启。

服务额外依赖同目录的 `ai-providers.mjs`、`ai-gateway.mjs`，以及原有 API 设置、助手和业务计算模块。交付时保留源码目录结构，不附带 `gemini.env` 或用户密钥文件。

测试使用模拟 API 和临时配置，验证多服务商保存/切换、原 Gemini 配置兼容、GPT 对话与清单输入、失败和超时等。真实密钥权限、网络与额度需要在设置页测试连接确认。
