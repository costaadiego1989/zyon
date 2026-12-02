import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import ts from "typescript";
const file=new URL("../components/ConversationShell.tsx",import.meta.url);
// Execute the actual closures with controlled hook bindings. This is native
// submission evidence, not browser evidence or real-model evaluation.
function callback(name:string,bindings:Record<string,unknown>){
 const source=ts.createSourceFile("ConversationShell.tsx",fs.readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);
 let selected:ts.Expression|undefined;
 function visit(node:ts.Node){
  if(ts.isVariableDeclaration(node)&&node.name.getText(source)===name)selected=node.initializer;
  if(ts.isPropertyAssignment(node)&&node.name.getText(source)===name)selected=node.initializer;
  ts.forEachChild(node,visit);
 }visit(source);assert.ok(selected);
 const helpers=source.statements.filter(node=>ts.isFunctionDeclaration(node)&&["normalizeVariantText","containsVariantValue","collectProductVariants","resolvePresentedVariantId","attachPresentedVariantId"].includes(node.name?.text??""));
 const code=ts.transpileModule(helpers.map(node=>node.getText(source)).join("\n")+"\nconst selected="+selected.getText(source),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return new Function(...Object.keys(bindings),code+"\nreturn selected;")(...Object.values(bindings));
}
function fixture(input:string){
 const sent:any[]=[];
 const bindings={input,isLoading:false,readingAttachment:false,pendingAttachment:null,
  oneBuyClickEnabled:{current:true},presentedProductVariantRef:{current:"v50"},detailScopeRef:{current:{}},
  messages:[{role:"agent",blocks:[{type:"product_card",data:{variants:[{id:"v50",value:"50 ml",available:true},{id:"v100",value:"100 ml",available:true}]}}]}],
  sendMessage:async(...args:any[])=>{sent.push(args);return{};},setPendingAttachment:()=>{},scrollToBottom:()=>{},
  setTimeout:()=>{},inputRef:{current:null},cart:{itemCount:0,total:0}};
 return{sent,bindings};
}
test("expanded variants free text never gains an inferred variant marker from numbers or references",async()=>{
 for(const text of ["Não quero 50 ml; preciso de uma alternativa.","Comprar o tamanho maior em vez de 50 ml","O preço é 50, mas prefiro 100 ml","Não adicione esse produto"]){
  const f=fixture(text);let prevented=false;
  callback("handleSubmit",f.bindings)({preventDefault:()=>{prevented=true;}});await Promise.resolve();
  assert.equal(prevented,true);assert.equal(f.sent.length,1);assert.equal(f.sent[0][0],text);assert.equal(f.sent[0][1],undefined);
 }
});
test("expanded variants voice preserves buyer text and server token despite a presented default variant",async()=>{
 const text="Comprar o tamanho maior em vez de 50 ml",f=fixture(text);
 await callback("onCommerceTurn",f.bindings)(text,"add_item_to_cart","server-turn-token");
 assert.deepEqual(f.sent,[[text,undefined,undefined,"server-turn-token"]]);
});
test("expanded variants explicit native selection passes its existing ID unchanged",async()=>{
 const command="Adicionar produto ao carrinho [variantId:v100]",f=fixture(command);
 callback("handleSubmit",f.bindings)({preventDefault:()=>{}});await Promise.resolve();
 assert.equal(f.sent[0][0],command);assert.equal(f.sent.length,1);
});
