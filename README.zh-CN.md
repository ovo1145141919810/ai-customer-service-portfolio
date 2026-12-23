# Review Desk · AI 客服系统

[English](README.md) · [系统设计](docs/architecture.md) · [同款追问与重复消息演示](docs/follow-up.png)

这是我实习期间参与开发和部署的 WhatsApp AI 客服项目。它需要解决的问题包括如何让客服回答有资料依据、怎样让用户追问时仍能指向同一商品，以及身份信息冲突时如何避免误发客户文件。

我参与的工作涵盖消息接入、AI 草稿、商品检索、人工审核、发送前校验和 Windows 服务部署。此仓库保留了经过脱敏的核心源码，并提供一个用虚构数据运行的独立演示。

![演示界面显示客户提问、建议回复、商品依据和发送前检查](docs/review-desk.png)

## 运行演示

使用 Node.js 24 和 npm。首次安装需要联网下载依赖。安装完成后，演示只在本机运行，无需连接数据库、填写密钥或登录 WhatsApp。

```sh
git clone https://github.com/ovo1145141919810/ai-customer-service-portfolio.git
cd ai-customer-service-portfolio
npm ci
npm run demo
```

打开 [本机 Review Desk](http://127.0.0.1:4173/)。在顶部 **Conversation** 菜单可切换中文、英文和马来语会话。需要停止时，在终端按 `Ctrl+C`。

## 面试时可以这样演示

1. 演示**同款追问**时，选择 Maya Lin，点击 **Approve & simulate**，再点 **Ask how to use it**。第二条消息没有提到商品名，系统仍会引用第一轮选定的目录记录。
2. 要模拟**重复消息**，点击 **Replay message**，在 **Event log** 查看去重记录。重复的请求不会产生第二条发送记录。
3. 要查看**身份冲突**如何处理，选择 Alex Reed 的发票请求。系统发现身份依据冲突，先阻止文件访问，此时只允许转人工。
4. 选择 Nadia Lim 查看**依据过期**的场景。此时需要点击 **Refresh evidence** 重新比对资料和草稿，才能继续模拟发送。
5. 选择 Eli Moore 查看**资料缺失**的场景。商品存在，但目录没有写使用频率，系统保留问题交给人工处理。

[查看手机端的中文会话截图](docs/mobile.png)

## 代码导读

| 模块 | 关键实现 |
| --- | --- |
| [WhatsApp 消息解析](packages/whatsapp-connector/src/normalize-message.ts) | 识别单聊文本，排除自己发出的消息，生成稳定的请求标识 |
| [商品检索与校验](packages/product-knowledge/src/workbook-catalogue.ts) | 记录目录版本和来源行，验证回复内容与时效 |
| [AstrBot 草稿桥接](plugins/sandbox_draft/draft.py) | 选择模型配置，检查输出是否完整，拒绝截断结果和意外的工具调用 |
| [身份判断](packages/customer-identity/src/match.ts) | 区分号码待核实、多人匹配、绑定冲突和确认状态 |
| [人工审核](apps/review-ui/src/components/ReviewQueue.tsx) | 展示待审回复、依据与审核操作 |
| [发送队列](packages/delivery-worker/src/approved-delivery-worker.ts) | 领取任务、复核依据与授权、记录发送结果 |
| [回执状态](packages/messaging/src/outbound-state.ts) | 防止乱序回执把已读状态退回已送达 |

## 验证

```sh
npm run verify
python -B -m unittest discover -s tests -p "test_*.py"
```

前一条命令执行类型检查、界面构建和 34 个测试文件中的 634 项测试。后一条命令运行 8 项 Python 离线测试，验证时使用 Python 3.13。可从[完整演示流程测试](tests/portfolio-flow.test.ts)和[插件测试](tests/test_bridge.py)开始阅读。

## 公开范围

演示复用原项目的消息解析、商品匹配、回复渲染、身份判断、资料校验和回执逻辑。目录内容、人物、对话、时间和回执均为虚构样例。演示使用确定性检索和本地回复模板，不调用在线模型，不访问真实财务系统，也不向外发送消息。

仓库未包含生产配置、登录会话、密钥、真实商品表、客户资料、发票、部署包或原始 Git 历史。这里的应用组件与插件供技术评审，不能用于恢复生产环境。
