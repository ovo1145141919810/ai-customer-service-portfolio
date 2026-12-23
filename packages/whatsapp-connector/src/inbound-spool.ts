import {z} from "zod";
import {displayBatchSchema,type DisplayBatch} from "../../conversation-inbox/src/contracts.js";
import {normalizedInboundEventSchema} from "../../channel-contracts/src/whatsapp-contracts.js";
export const inboundSpoolRecordSchema=z.object({key:z.string().min(1).max(400),boundaryId:z.uuid(),
  firstObservedAt:z.iso.datetime({offset:true}),batch:displayBatchSchema,events:z.array(normalizedInboundEventSchema).max(25),
  stage:z.enum(["normalizing_pending","capture_pending","processing_pending","complete","dead_letter"]),
  normalizationHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),reason:z.string().regex(/^[a-z_]{1,64}$/).optional()}).strict();
export type InboundSpoolRecord=Omit<z.infer<typeof inboundSpoolRecordSchema>,"batch"> & {batch:DisplayBatch};
export interface InboundSpool{
  putIfAbsent(record:InboundSpoolRecord):Promise<InboundSpoolRecord>;
  loadPending():Promise<InboundSpoolRecord[]>;
  markPrepared(record:InboundSpoolRecord):Promise<void>;
  markCaptured(key:string):Promise<void>;
  markComplete(key:string):Promise<void>;
  markDeadLetter(key:string,reason:string):Promise<void>;
}
