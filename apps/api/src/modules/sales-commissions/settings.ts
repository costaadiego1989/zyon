import { BadRequestException, ConflictException } from "@nestjs/common";
import type { PrismaClient, Prisma } from "@prisma/client";
import { lockTeam, requireTeamManager } from "../team/application/use-cases/team-membership.js";

export type Member = { id:string; paused:boolean; rateBps?: number | null };
export type Policy = { version:number; enabled:boolean; mode:"hybrid"|"traditional"; rateBps:number; members:Member[] };
const rate=(x:number)=>Number.isInteger(x)&&x>=0&&x<=10000;
export const defaults:Policy={version:0,enabled:false,mode:"traditional",rateBps:0,members:[]};
export async function readPolicy(db:Prisma.TransactionClient,merchantId:string) {
  const row=await db.salesRotationConfig.findFirst({where:{merchantId},orderBy:{version:"desc"}});
  if(!row)return defaults;
  const {version,enabled,mode,rateBps,members}=row;
  return {version,enabled,mode,rateBps,members} as Policy;
}
export async function savePolicy(db:PrismaClient,merchantId:string,actorId:string,p:Policy) {
  if(!p||!Number.isSafeInteger(p.version)||typeof p.enabled!=="boolean"||!["hybrid","traditional"].includes(p.mode)
    ||!rate(p.rateBps)||!Array.isArray(p.members)||p.members.length>1000
    ||p.members.some(m=>!m||typeof m.id!=="string"||!m.id.trim()||typeof m.paused!=="boolean"||(m.rateBps!=null&&!rate(m.rateBps)))
    ||new Set(p.members.map(m=>m.id)).size!==p.members.length)throw new BadRequestException("invalid_sales_policy");
  const members=p.members.map(({id,paused,rateBps})=>({id,paused,rateBps:rateBps??null}));
  return db.$transaction(async tx=>{
    await lockTeam(tx,merchantId);
    await requireTeamManager(tx,merchantId,actorId);
    if((await readPolicy(tx,merchantId)).version!==p.version)throw new ConflictException("sales_policy_changed");
    const count=await tx.merchantTeamMember.count({where:{merchantId,role:"SELLER",userId:{in:members.map(m=>m.id)},user:{merchantId,disabledAt:null,role:"seller"}}});
    if(count!==members.length)throw new BadRequestException("invalid_sales_members");
    await tx.salesRotationConfig.create({data:{merchantId,actorId,version:p.version+1,enabled:p.enabled,mode:p.mode,rateBps:p.rateBps,members}});
    return readPolicy(tx,merchantId);
  });
}