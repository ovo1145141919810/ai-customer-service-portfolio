# Review Desk · AI customer support

**[中文介绍](README.zh-CN.md) · [How it works](docs/architecture.md) · [Follow-up and replay](docs/follow-up.png)**

How do you keep a support assistant on the right product when a customer says “How do I use that one?” What happens if the message arrives twice, or the evidence behind the answer expires before approval?

I worked on this WhatsApp support system during my internship. My work covered message intake, AI-assisted drafting, product lookup, the human review desk, delivery checks and the Windows service rollout. This repository contains a sanitised selection of the implementation and a local demo built for interviews.

![Review Desk in the local sandbox. A product question, a suggested reply and its source checks appear side by side.](docs/review-desk.png)

## Try it locally

Use **Node.js 24** with npm. The first install downloads the locked dependencies. Once installed, the demo runs locally with fictional data, without an account, API key or database.

```sh
git clone https://github.com/ovo1145141919810/ai-customer-service-portfolio.git
cd ai-customer-service-portfolio
npm ci
npm run demo
```

Open [the local Review Desk](http://127.0.0.1:4173/). Press `Ctrl+C` in the terminal to stop it. The **Conversation** menu switches the sample messages and replies among English, Chinese and Malay.

### A two-minute walkthrough

| Open | Try | What to look for |
| --- | --- | --- |
| Maya Lin | **Approve & simulate** → **Ask how to use it** → **Replay message** | The follow-up keeps the original product. The event log records the duplicate and the delivery count stays at one. |
| Alex Reed | Inspect the invoice request | Conflicting identity evidence blocks document access. Only a human handoff is available. |
| Nadia Lim | **Refresh evidence** | The original check is over 120 seconds old. Approval becomes available after the draft matches the refreshed source. |
| Eli Moore | Inspect the usage question | The product exists, but the record lacks usage instructions. The desk routes the question to a reviewer. |

The sandbox runs the project's message normalisation, matching, reply rendering, evidence validation and delivery-state code. It uses a small synthetic catalogue, deterministic retrieval and simulated delivery receipts. It never signs in to WhatsApp, calls a hosted model or retrieves an invoice.

## Engineering decisions

- **Bind replies to a source.** A catalogue selection carries a row and a source fingerprint. A reply captures the selected facts, language and check time. The [evidence validator](packages/product-knowledge/src/workbook-catalogue.ts) checks the document again before simulated delivery.
- **Treat delivery as a state machine.** The [in-memory repository](packages/messaging/src/in-memory-app-repository.ts) deduplicates two identifiers. [Receipt transitions](packages/messaging/src/outbound-state.ts) keep a late acknowledgement from moving a read message backwards.
- **Separate drafting from authorisation.** The [AstrBot bridge](plugins/sandbox_draft/draft.py) checks completion status and rejects incomplete output. The [delivery worker](packages/delivery-worker/src/approved-delivery-worker.ts) performs a separate check when processing a claimed reply.
- **Keep private records behind an identity check.** The [identity classifier](packages/customer-identity/src/match.ts) distinguishes conflicting, incomplete and ambiguous matches. The demo exercises the blocked path before any financial lookup.

## Verify the export

```sh
npm run verify
python -B -m unittest discover -s tests -p "test_*.py"
```

The first command compiles TypeScript, builds the React interface and runs **634 tests in 34 Vitest files**. The second runs **8 Python tests** using only the standard library and a simulated provider. Python 3.13 was used for verification. Start with [the end-to-end sandbox scenarios](tests/portfolio-flow.test.ts) and [the bridge tests](tests/test_bridge.py).

## What is included

The [system walkthrough](docs/architecture.md) distinguishes the original service components from the interview demo. The [Review Desk components](apps/review-ui/src/components), [message processor](packages/messaging/src/review-inbound-processor.ts), [review service](packages/review-service/src/review-service.ts) and [Python plugin](plugins/sandbox_draft) are provided for code review. The [demo](demo) has a separate entry point and uses a subset of these modules.

The public export omits production configuration, credentials, sessions, business datasets, private conversations, attachments, deployment archives and the original commit history. It cannot restore the production system.
