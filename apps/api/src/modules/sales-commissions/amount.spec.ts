import { test } from "node:test";
import assert from "node:assert/strict";
import {rotate} from "./rotation.js";
import {commission} from "./amount.js";
test("SALES-10 Cálculo em centavos", async () => {
  for(const [rateBps,expected] of [[525,1313],[0,0],[null,1000]] as const){
    const selected=rotate({version:1,enabled:true,mode:"hybrid",rateBps:400,
      members:[{id:"a",paused:false,rateBps}]},new Set(["a"]),null,"a");
    assert.equal(commission(25000,selected.rateBps),expected);
  }
  assert.equal(commission(25000,400),1000);
  assert.equal(commission(25000,500),1250);
  assert.equal(commission(1,5000),1);
  assert.equal(commission(1000,0),0);
  for(const x of [-1,0.5,10001]) assert.throws(()=>commission(50,x));
});
