# From a customer question to a checked reply

[Back to the project](../README.md) · [中文介绍](../README.zh-CN.md)

## The original workflow

A customer can ask for a recommendation, follow up without naming the product and then ask for a document. Those requests arrive in the same chat, but they require different evidence and different permissions.

```mermaid
flowchart TD
  A[Incoming WhatsApp event] --> B[Normalise and identify duplicates]
  B --> C{What does this request need?}
  C -->|Product question| D[Catalogue and conversation context]
  C -->|Private record| E[Identity and account checks]
  E -->|Conflicting or incomplete| H[Human review]
  E -->|Authorised| F[Scoped business data]
  D --> G[Draft and check supporting facts]
  F --> G
  G -->|Review required| H
  G -->|Eligible for automation| I[Queued delivery]
  H -->|Approved| I
  I --> J{Still authorised and current?}
  J -->|No| K[Hold or reassess]
  J -->|Yes| L[Send and record receipts]
```

The diagram describes the internship system. The public demo runs four scripted conversations. The message parser, product reference checks and delivery transitions run locally. The illustrated financial lookup, external channels and live model calls stay disconnected.

## Following one product across turns

The first message asks for a hydrating mask and its ingredients. A recommendation has to select an actual catalogue record before the answer can describe it. When the customer asks “How do I use that one?”, running a fresh search for those words can select an unrelated item.

The [catalogue lookup](../packages/product-knowledge/src/workbook-catalogue.ts) uses the selected row together with the catalogue fingerprint. In the demo, the follow-up explicitly requires the anchored document. The reply renderer verifies that the supplied product still matches the selected source record. The evidence contract records the requested fields, missing fields, conversation version and a fingerprint of the answer.

![A follow-up resolves to the same mask. A repeated event is ignored while the delivery count remains one.](follow-up.png)

Reproduce this by approving Maya's first reply, asking how to use the product and replaying the second incoming message. The **Event log** shows both the source match and the duplicate decision. The follow-up is still waiting for its own approval.

## Where the system can stop a reply

| Decision | Failure case | Behaviour to inspect |
| --- | --- | --- |
| Intake | A channel delivers the same event twice | [Registration](../packages/messaging/src/in-memory-app-repository.ts) checks request and channel identifiers before creating a delivery. |
| Identity | Phone evidence conflicts or several customer records match | [Classification](../packages/customer-identity/src/match.ts) records a conflict. In the demo, the invoice scenario stops before a document lookup. |
| Draft | The model returns a truncated response or requests a tool | [The plugin](../plugins/sandbox_draft/draft.py) rejects the completion. [Tests](../tests/test_bridge.py) simulate the provider. |
| Product facts | A record lacks directions | [Field checks](../packages/product-knowledge/src/workbook-catalogue-contracts.ts) mark the gap. The sandbox withholds the draft and offers a handoff. |
| Dispatch | The answer was modified or the reference expired | A [validation pass](../tests/portfolio-flow.test.ts) rejects changed content and checks the 120-second boundary using a simulated clock. |
| Receipt | An older delivery update arrives after a newer one | [The state machine](../packages/messaging/src/outbound-state.ts) recognises receipt regressions. The repository preserves the more advanced state. |

## What actually runs here

The [React sandbox](../demo/ui/main.tsx) sends a case identifier, a language and a bounded sequence of actions to a [loopback server](../demo/server.ts). Each request reconstructs one case in a fresh in-memory repository. The UI stores its action history in the current tab. Resetting it discards that history.

[The scenario runner](../demo/engine.ts) creates WhatsApp-shaped test events. [The sample catalogue](../packages/product-knowledge/src/sample-catalogue.ts) uses three small feature vectors and fixed translations so the walkthrough is reproducible. Real embedding generation, model inference, inbox persistence and message transport are outside this demo. The product data in the screenshots is fictional.

## Reading the service code

| Area | Starting points |
| --- | --- |
| Message intake and recovery | [Normalisation](../packages/whatsapp-connector/src/normalize-message.ts) · [Durable forwarding](../packages/whatsapp-connector/src/durable-inbound-forwarder.ts) · [Review processing](../packages/messaging/src/review-inbound-processor.ts) |
| Model boundary | [TypeScript client](../packages/agent/src/astrbot-draft-provider.ts) · [Python bridge](../plugins/sandbox_draft/main.py) · [Provider settings](../plugins/sandbox_draft/provider_settings.py) |
| Evidence and language | [Catalogue contracts](../packages/product-knowledge/src/workbook-catalogue-contracts.ts) · [Controlled replies](../packages/product-knowledge/src/controlled-catalogue-reply.ts) |
| Review and handoff | [Queue](../apps/review-ui/src/components/ReviewQueue.tsx) · [Review actions](../apps/review-ui/src/components/ReviewActions.tsx) · [Review service](../packages/review-service/src/review-service.ts) |
| Controlled delivery | [Approved delivery worker](../packages/delivery-worker/src/approved-delivery-worker.ts) · [Send gate](../packages/connector-service/src/file-send-gate.ts) |

## Deployment lessons

Moving the original service from a workstation to a Windows server introduced an ownership problem. Running two active connectors could produce duplicate replies. The cutover checked readiness, stopped the local owner, transferred state and verified the new owner before enabling service supervision through NSSM. Dashboard availability, channel readiness and actual delivery were checked separately.

The portfolio deliberately uses a new Git history and fictional inputs. The service adapters illustrate integration boundaries and require separate infrastructure. This export includes no live database, provisioned model, WhatsApp session, service credentials, production media or server migration tooling.
