import {z} from 'zod';

const id=z.string().trim().min(1).max(191);
const label=z.string().trim().min(1).max(1000);
const paymentView=z.array(z.object({key:label,label})).min(1).max(32);
const shippingView=z.array(z.object({key:label,label,cost:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()})).min(1).max(32);
const addressView=z.object({formatted:z.string().trim().min(1).max(2000)});
type Context={merchantId?:unknown;sessionId?:unknown;
 navigation?:{paymentMethods?:unknown;shippingOptions?:unknown;address?:unknown};
 publicHandlers?:{searchCatalog?:unknown;checkShipping?:unknown;checkInventory?:unknown}};

/** Configuration evidence only. No reads execute here, and no result or permission is inferred. */
export function checkoutReadCapabilities(offeredTools:readonly string[],context:Context){
 const availableReadTools:string[]=[];
 if(id.safeParse(context.merchantId).success&&id.safeParse(context.sessionId).success){
  const offered=new Set(offeredTools),view=context.navigation;
  if(view){
   if(offered.has('show_payment_methods')&&paymentView.safeParse(view.paymentMethods).success)availableReadTools.push('show_payment_methods');
   if(offered.has('show_shipping_options')&&shippingView.safeParse(view.shippingOptions).success)availableReadTools.push('show_shipping_options');
   if(offered.has('confirm_address')&&addressView.safeParse(view.address).success)availableReadTools.push('confirm_address');
   if(offered.has('request_cep'))availableReadTools.push('request_cep');
  }
  const handlers=context.publicHandlers;
  for(const [name,handler] of [['search_catalog',handlers?.searchCatalog],['check_shipping',handlers?.checkShipping],['check_inventory',handlers?.checkInventory]] as const){
   if(offered.has(name)&&typeof handler==='function')availableReadTools.push(name);
  }
 }
 return{schemaVersion:1 as const,availableReadTools,grantsActions:false as const,establishesReadAuthorization:false as const,
  confirmsExecution:false as const,provesCommercialEligibility:false as const};
}
export type CheckoutReadCapabilities=ReturnType<typeof checkoutReadCapabilities>;
