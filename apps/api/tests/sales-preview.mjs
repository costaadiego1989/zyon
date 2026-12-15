import {seed} from "../src/modules/sales-commissions/seed.js";
const [command,batch]=process.argv.slice(2);
if(!["seed","remove"].includes(command)||!batch)throw Error("expected seed|remove and a batch");
const result=await seed(process.env.DATABASE_URL??"",batch,command==="remove");
console.log(JSON.stringify(result,null,2));