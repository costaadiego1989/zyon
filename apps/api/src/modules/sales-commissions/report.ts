import {BadRequestException} from "@nestjs/common";
import {Prisma,type PrismaClient} from "@prisma/client";
import {normalizePeriod} from "../dashboard/application/finance-dashboard.use-case.js";

export type Query={from?:string;to?:string;sellerId?:string;page?:string};
type Summary={sellerId:string;label:string;count:number;assisted:number;rotation:number;baseCents:number;creditCents:number;adjustments:number;balance:number;average:number;conversion:number|null};
export async function salesReport(db:PrismaClient,merchantId:string,q:Query){
  const {from,to,start,endExclusive}=normalizePeriod(q);
  const sellerId=q.sellerId??null,page=Number(q.page??1);
  if(!Number.isSafeInteger(page)||page<1||page>1000000||sellerId!==null&&(typeof sellerId!=="string"||!sellerId.trim()))throw new BadRequestException("invalid_sales_query");
  return db.$transaction(async tx=>{
    const rows=await tx.$queryRaw<Summary[]>`
      WITH ledger AS (
        SELECT e.seller_id, COUNT(*) FILTER(WHERE movement='credit')::int AS count,
          COUNT(*) FILTER(WHERE movement='credit' AND origin='assisted')::int AS assisted,
          COUNT(*) FILTER(WHERE movement='credit' AND origin='rotation')::int AS rotation,
          COALESCE(SUM(base_cents) FILTER(WHERE movement='credit'),0)::float8 AS base,
          COALESCE(SUM(amount_cents) FILTER(WHERE movement='credit'),0)::float8 AS credit,
          COALESCE(SUM(amount_cents) FILTER(WHERE movement!='credit'),0)::float8 AS adjustments
        FROM sales_commission_entries e JOIN sales_attributions a USING(merchant_id,order_id,seller_id)
        WHERE merchant_id=${merchantId} AND occurred_at>=${start} AND occurred_at<${endExclusive}
          AND (${sellerId}::text IS NULL OR e.seller_id=${sellerId}) GROUP BY e.seller_id
      ), sessions AS (
        SELECT p.seller_id,COUNT(DISTINCT p.session_id) AS total,COUNT(DISTINCT a.session_id) AS paid
        FROM sales_participations p LEFT JOIN sales_attributions a ON p.merchant_id=a.merchant_id AND a.session_id=p.session_id
          AND a.assistant_id=p.seller_id AND a.created_at>=p.accepted_at AND a.created_at<${endExclusive}
        WHERE p.merchant_id=${merchantId} AND p.accepted_at>=${start} AND p.accepted_at<${endExclusive}
          AND (${sellerId}::text IS NULL OR p.seller_id=${sellerId}) GROUP BY p.seller_id
      ) SELECT seller_id AS "sellerId",COALESCE(u.email,seller_id) AS label,
        COALESCE(count,0) AS count,COALESCE(assisted,0) AS assisted,COALESCE(rotation,0) AS rotation,
        COALESCE(base,0) AS "baseCents",COALESCE(credit,0) AS "creditCents",COALESCE(adjustments,0) AS adjustments,
        COALESCE(credit+adjustments,0) AS balance,COALESCE(ROUND(base/NULLIF(count,0)),0) AS average,
        ROUND(100.0*paid/NULLIF(total,0),1)::float8 AS conversion
      FROM ledger FULL JOIN sessions USING(seller_id)
      LEFT JOIN merchant_users u ON u.id=seller_id AND u.merchant_id=${merchantId} ORDER BY label,seller_id`;
    const movements=await tx.salesCommissionEntry.findMany({where:{merchantId,sellerId:sellerId??undefined,occurredAt:{gte:start,lt:endExclusive}},
      orderBy:[{occurredAt:"desc"},{orderId:"asc"},{movement:"asc"}],take:51,skip:(page-1)*50});
    const sales=await tx.salesAttribution.findMany({where:{merchantId,sellerId:sellerId??undefined,orderId:{in:movements.map(m=>m.orderId)}},
      select:{orderId:true,baseCents:true,rateBps:true,origin:true,disputed:true}});
    const details=movements.slice(0,50).map(({orderId,sellerId,movement,occurredAt,amountCents})=>({
      ...sales.find(s=>s.orderId===orderId),orderId,sellerId,movement,occurredAt,amountCents
    }));
    return {from,to,rows,details,page,hasMore:movements.length>50};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}