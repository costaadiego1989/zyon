import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import { ClaimWhatsAppConversationUseCase } from "../support/application/claim-whatsapp-conversation.use-case.js";
import { ReadWhatsAppConversationsUseCase } from "../support/application/read-whatsapp-conversations.use-case.js";
import { PrismaWhatsAppHandoffRepository } from "../whatsapp-channel/infrastructure/repositories/prisma-whatsapp-handoff.repository.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimHumanHandoff } from "../whatsapp-channel/domain/services/whatsapp-handoff-state.js";
import { authorizeWhatsAppOperator } from "../whatsapp-channel/domain/services/whatsapp-operator-authorization.js";
test("SALES-05 Fila de conversas", async () => {
  const merchantId=crypto.randomUUID(), ticketId=crypto.randomUUID();
  await db.merchant.create({data:{id:merchantId,name:"Local queue"}});
  try {
    const {id:configId}=await db.whatsAppChannelConfig.create({data:{merchantId,deviceId:"test"}});
    const {id:whatsappSessionId}=await db.whatsAppSession.create({data:{merchantId,deviceId:"test",buyerPhone:"synthetic"}});
    await db.supportTicket.create({data:{id:ticketId,merchantId,sessionId:whatsappSessionId,source:"whatsapp",status:"open",buyerMessage:"private",createdAt:new Date()}});
    await db.whatsAppHandoffBinding.create({data:{merchantId,configId,whatsappSessionId,ticketId,mode:"waiting_human",epoch:1}});
    const claim=new ClaimWhatsAppConversationUseCase(db,new PrismaWhatsAppHandoffRepository(db));
    const read=new ReadWhatsAppConversationsUseCase(db);
    const sellers=["a","b"].map(userId=>({userId,role:"seller",tenantId:merchantId,kind:"human",email:"s@example.invalid"} as const));
    assert.equal((await read.list(sellers[0],{})).data[0].buyerMessage,"Aguardando atendimento");
    const attempts=await Promise.allSettled(sellers.map(s=>claim.execute(s,ticketId,{expectedEpoch:1})));
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1,JSON.stringify(attempts));
    const owner=await db.supportTicket.findUniqueOrThrow({where:{id:ticketId}});
    const other=sellers.find(s=>s.userId!==owner.assignedTo)!;
    assert.deepEqual((await read.list(other,{})).data,[]);
    await assert.rejects(read.detail(other,ticketId,{}),/whatsapp_case_not_found/);
  } finally {
    await db.whatsAppHandoffBinding.deleteMany({where:{merchantId}});
    await db.whatsAppSession.deleteMany({where:{merchantId}});
    await db.supportTicket.deleteMany({where:{merchantId}});
    await db.whatsAppChannelConfig.deleteMany({where:{merchantId}});
    await db.outboxMessage.deleteMany({where:{merchantId}});
    await db.merchant.delete({where:{id:merchantId}});
    await db.$disconnect();
  }
  const scope={merchantId:"m",configId:"c",whatsappSessionId:"w"};
  const waiting={...scope,id:"b",mode:"waiting_human" as const,epoch:1,ticketId:"t",assignedOperatorId:null};
  const state=claimHumanHandoff(waiting,scope,"t",1,"s").state;
  assert.throws(()=>claimHumanHandoff(state,scope,"t",1,"other"));
  const ticket={id:"t",merchantId:"m",sessionId:"w",source:"whatsapp",mergedIntoId:null,status:"in_progress",assignedTo:"s"};
  const p={kind:"human",role:"seller",tenantId:"m",userId:"s",email:"s@example.invalid"} as const;
  assert.equal(authorizeWhatsAppOperator(scope,state,ticket,p).operatorId,"s");
  assert.throws(()=>authorizeWhatsAppOperator(scope,state,ticket,{...p,userId:"other"}));
  assert.throws(()=>authorizeWhatsAppOperator(scope,state,ticket,{...p,tenantId:"other"}));
});
