import {PrismaClient} from "@prisma/client";
import {commission} from "./amount.js";
import {postSale,lockSales} from "./posting.js";
import {salesReport} from "./report.js";

/** Only the dedicated local QA database. No MerchantUser, payment, order or outbox writes. */
export async function seed(url:string,batch:string,remove=false){
  if(process.env.NODE_ENV==="production"||!/^postgresql:\/\/postgres:[a-zA-Z0-9_-]+@127\.0\.0\.1:15642\/sales_local$/.test(url))throw new Error("local_only");
  if(!/^[a-z0-9]{1,28}$/.test(batch))throw new Error("invalid_batch");
  const db=new PrismaClient({datasourceUrl:url});
  const merchantId="athom-preview-"+batch;
  try{
    await db.$transaction(async tx=>{
      await lockSales(tx,merchantId);
      if(await tx.merchant.findUnique({where:{id:merchantId}}))throw Error("real_merchant_forbidden");
      if(remove){
        await tx.salesCommissionEntry.deleteMany({where:{merchantId}});
        await tx.salesAttribution.deleteMany({where:{merchantId}});
        await tx.salesParticipation.deleteMany({where:{merchantId}});
        await tx.salesRotationState.deleteMany({where:{merchantId}});
        return;
      }
      const active=new Set(["Ana","Bruno","Carla"]);
      const policy={mode:"hybrid" as const,enabled:true,version:1,rateBps:400,members:[...active].map(id=>({id,paused:false}))};
      for(const [index,baseCents] of [50000,30000,80000,40000].entries()){
        const orderId="TESTE-"+batch+"-"+(index+1),sessionId=orderId;
        const paidAt=new Date(Date.UTC(2026,11,12+index,15));
        const assistantId=index===1?"Carla":null;
        if(assistantId)await tx.salesParticipation.createMany({data:[{merchantId,sessionId,sellerId:assistantId,messageId:orderId,acceptedAt:new Date(+paidAt-60000)}],skipDuplicates:true});
        await postSale(tx,{merchantId,sessionId,orderId,baseCents,paidAt,assistantId},policy,active,commission);
      }
    });
    return {merchantId,simulation:true,...await salesReport(db,merchantId,{from:"2026-12-01",to:"2026-12-31"})};
  }finally{await db.$disconnect()}
}