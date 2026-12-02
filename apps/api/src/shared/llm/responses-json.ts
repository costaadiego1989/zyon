import {z} from 'zod';

const count=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const message=z.object({type:z.literal('message'),role:z.literal('assistant').optional(),status:z.literal('completed').optional(),
 content:z.tuple([z.object({type:z.literal('output_text'),text:z.string().min(1).max(100_000)})]),
 refusal:z.string().max(0).optional(),tool_calls:z.array(z.never()).max(0).optional(),function_call:z.never().optional()});
const envelope=z.object({status:z.literal('completed'),error:z.null().optional(),incomplete_details:z.null().optional(),
 output:z.array(z.union([message,z.object({type:z.literal('reasoning')})])).min(1).max(16),
 usage:z.object({input_tokens:count,output_tokens:count,total_tokens:count.optional(),input_tokens_details:z.object({cached_tokens:count}).optional()})
}).superRefine((body,ctx)=>{
 const total=body.usage.input_tokens+body.usage.output_tokens;
 if(!Number.isSafeInteger(total)||body.usage.total_tokens!==undefined&&body.usage.total_tokens!==total
  ||body.usage.input_tokens_details&&body.usage.input_tokens_details.cached_tokens>body.usage.input_tokens
  ||body.output.filter(item=>item.type==='message').length!==1)ctx.addIssue({code:'custom',message:'invalid_completion'});
});

/** API metadata is structural admission, never a semantic verdict. */
export function completedResponsesText(body:unknown):string|undefined{
 const result=envelope.safeParse(body);if(!result.success)return undefined;
 const output=result.data.output.find(item=>item.type==='message');return output?.type==='message'?output.content[0].text:undefined;
}

/** Keep cancellation active while consuming the body, before JSON allocation. */
export async function readBoundedResponseJson(response:Response,signal:AbortSignal,limit=1_000_000):Promise<unknown>{
 signal.throwIfAborted();if(!response.body)throw new Error('missing_model_body');
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0,finished=false;
 const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
 try{
  while(true){const chunk=await reader.read();signal.throwIfAborted();if(chunk.done){finished=true;break;}size+=chunk.value.byteLength;if(size>limit)throw new Error('model_body_limit');chunks.push(chunk.value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }finally{signal.removeEventListener('abort',abort);if(!finished)await reader.cancel().catch(()=>{});reader.releaseLock();}
}
