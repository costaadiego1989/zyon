import { test } from "node:test";
import assert from "node:assert/strict";
import {rotate} from "./rotation.js";
test("SALES-08 Rodízio por loja", async () => {
  for(const mode of ["traditional","hybrid"] as const){
    const members=["A","B","C"].map(id=>({id,paused:false}));
    const p={mode,enabled:true,rateBps:400,version:1,members};
    let last:string|null=null;
    const results=[null,"C",null,null].map(a=>{const r=rotate(p,new Set(["A","B","C"]),last,a);last=r.last;return r.sellerId});
    assert.deepEqual(results,mode==="traditional"?["A","B","C","A"]:["A","C","B","C"]);
    members[1].paused=true;
    assert.equal(rotate(p,new Set(["B","C"]),"A","B").sellerId,"C");
    assert.deepEqual(rotate(p,new Set(),"A",null),{last:"A",sellerId:null,rateBps:0,origin:"unassigned"});
  }
});
