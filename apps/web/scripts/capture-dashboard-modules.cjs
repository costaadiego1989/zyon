// Marketing screenshots from the real local dashboard, using synthetic data only.
// Run with the dashboard dev server on :5175. No account or live API is used.
const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs/promises');
const root = path.resolve(__dirname, '..');
const stamp = '2026-09-24T12:00:00.000Z';
const merchant = { id:'mrc_visual_demo', name:'Zyon Demo', slug:'zyon-demo', plan:'BOTH', role:'OWNER', email:'demo@example.test', onboarding_completed:true };
const products = ['Fone sem fio Studio', 'Teclado mecânico Air', 'Mouse ergonômico', 'Câmera Wi-Fi Home', 'Carregador USB-C', 'Smartwatch Active'].map((name,i)=>({
  id:`product_${i}`, merchantId:merchant.id, name, slug:`produto-${i}`, description:'Produto demonstrativo', isActive:true, categoryId:'cat_tech', createdAt:stamp, updatedAt:stamp,
  variants:[{id:`variant_${i}`,sku:`ZY-${100+i}`,attributes:{Cor:'Preto'},isActive:true,basePriceInCents:19900+i*4500,costInCents:10000,currency:'BRL',taxPercent:0,stockQuantity:35+i*12,stockReserved:2,media:[]}]
}));
const categories = [{id:'cat_tech',merchant_id:merchant.id,name:'Tecnologia',slug:'tecnologia',parent_id:null,is_active:true,sort_order:0,product_count:6,created_at:stamp,updated_at:stamp}];
const series = [4100,5600,4800,7100,6600,8900,11350].map((value,i)=>({date:`2026-09-${18+i}`,value}));
const theme = {accentColor:'#49c78e',textColor:'#e9f1ed',backgroundColor:'#101d17',fontFamily:'Manrope, sans-serif',headerTitle:'Zyon Demo',agentName:'Assistente Zyon'};
const features = Object.fromEntries(['revenueManager','aiSpreadsheetImport','inventory','advancedRules','autonomousAgent','storefront','checkout','experiments','multiStore','erpIntegrations','customDomain','knowledge','cartRecovery'].map(k=>[k,true]));
const orders = products.map((p,i)=>({id:`order_${i+1}`,merchant_id:merchant.id,external_order_id:`ZY-${2400+i}`,status:'approved',total_amount:199+i*45,total:199+i*45,currency:'BRL',created_at:stamp,updated_at:stamp,buyer_name:`Cliente Demo ${i+1}`,customer_name:`Cliente Demo ${i+1}`,customer_email:`cliente${i+1}@example.test`,payment_method:'pix',items:[{product_name:p.name,quantity:1,unit_price:199+i*45}],shipping_status:i%2?'shipped':'delivered'}));
const period = {from:'2026-09-01',to:'2026-09-30',time_zone:'America/Sao_Paulo'};
const unknown = new Set();
function fixture(p) {
  if(p.endsWith('/merchants/me')) return merchant;
  if(p.endsWith('/merchants/me/stores')) return {data:[{...merchant,is_active:true,is_current:true}]};
  if(p.endsWith('/billing/subscription')) return {plan:'scale',status:'active',trial_expired:false,features,limits:{},transaction_fee_cents:0};
  if(p.endsWith('/onboarding')) return {completed:true,steps:[],progress:100};
  if(p.endsWith('/auth/me')||p==='/me') return {id:'demo_owner',name:'Equipe Zyon',email:'demo@example.test'};
  if(p.endsWith('/store-settings')) return {company:{razaoSocial:'Zyon Demo'},registration_pending:false,plan_selection_pending:false};
  if(p.endsWith('/theme')) return theme;
  if(p.endsWith('/rules')) return {maxDiscountPercent:10,minimumMarginPercent:20,allowFreeShipping:true,paymentMethods:['pix','credit_card'],agentName:'Assistente Zyon',tone:'consultative',language:'pt-BR',greeting:'Olá! Vamos encontrar o produto ideal para você?',persona:'Atendimento claro e consultivo',allowShippingDiscount:true};
  if(p.includes('/hypotheses')) return {data:[]};
  if(p.includes('/timeseries/')) return {merchant_id:merchant.id,period:'7d',revenue_daily:series,orders_daily:series.map(x=>({...x,value:Math.round(x.value/200)})),sessions_daily:series.map(x=>({...x,value:Math.round(x.value/30)})),conversion_daily:series.map((x,i)=>({...x,value:5+i*.5}))};
  if(p.includes('/store-overview/')) return {merchant_id:merchant.id,revenue:48450,orders_count:243,average_ticket:199.38,products_sold:316,new_customers:82,abandonment_rate:0.128,orders_by_status:{completed:182,approved:43,pending:18},top_products:products.map((p,i)=>({product_id:p.id,name:p.name,quantity:48-i*4,revenue:9500-i*500})),recent_orders:orders};
  if(p.includes('/overview/')) return {merchant_id:merchant.id,conversations_started:1240,offers_viewed:680,offers_accepted:320,orders_completed:243,conversion_rate_with_agent:0.196,average_discount:4.5,incremental_revenue:8200,recent_sessions:[],recent_offers:[]};
  if(p.includes('/funnel')) return {steps:[],bottleneck:null,conversionRate:19.6};
  if(p.includes('/finance/summary')) return {period,generated_at:stamp,currency:'BRL',metrics:{completed_orders_gross_brl:48450,completed_orders:243,average_completed_order_value_brl:199.38,refunds_confirmed_brl:0},series:series.map(s=>({date:s.date,completed_orders_gross_brl:s.value,refunds_brl:0})),payment_methods:[{method:'pix',completed_orders_gross_brl:31000,orders:156},{method:'credit_card',completed_orders_gross_brl:17450,orders:87}],scope_note:'Dados demonstrativos'};
  if(p.includes('/finance/transactions')) return {period,generated_at:stamp,currency:'BRL',page:1,total:6,limit:20,items:orders.map(o=>({id:o.id,kind:'sale',occurred_at:stamp,amount_brl:o.total,currency:'BRL',order_reference:o.external_order_id,payment_method:'pix',status:'completed'}))};
  if(p.includes('/finance/payouts')) return {items:[],currency:'BRL',scope_note:'Dados demonstrativos'};
  if(p.endsWith('/orders')) return {data:orders,next_cursor:null};
  if(p.endsWith('/inventory/summary')) return {totalSkus:128,lowStockCount:0,outOfStockCount:0,totalValueCents:6845000};
  if(p.endsWith('/inventory/items')) return {total:6,items:products.map((p,i)=>({id:p.id,merchantId:merchant.id,sku:p.variants[0].sku,productName:p.name,locationId:'loc_demo',locationName:'Estoque principal',quantity:48+i*12,reserved:2,reorderPoint:10,lowStockThreshold:5,avgCostCents:10000,createdAt:stamp,updatedAt:stamp}))};
  if(p.endsWith('/inventory/locations')) return [{id:'loc_demo',name:'Estoque principal',kind:'warehouse',isDefault:true,isActive:true}];
  if(p.endsWith('/inventory/alerts')) return [];
  if(p.endsWith('/inventory/movements')) return {movements:[],total:0};
  if(p.endsWith('/products')) return {products,total:products.length};
  if(p.endsWith('/categories')) return categories;
  if(p.includes('payment-connections')) return [];
  if(p.endsWith('/checkout-settings')) return {mode:'autonomous'};
  if(/notifications|connections|webhooks|api-keys|imports/.test(p)) return [];
  unknown.add(p);
  return {data:[],items:[],total:0};
}
(async()=>{
  const output = path.join(root,'assets','dashboard-modules');
  await fs.mkdir(output,{recursive:true});
  const browser = await chromium.launch({headless:true});
  // Capture real 2x pixels, not an enlarged or recompressed 1x screenshot.
  const page = await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  let errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const request=route.request();
    if(['xhr','fetch'].includes(request.resourceType())) {
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(fixture(new URL(request.url()).pathname))});
    }
    return route.continue();
  });
  const report=[];
  const modules=process.argv.slice(2);
  for(const key of modules.length?modules:['overview','finance','shipments','catalog','inventory','agent-config','payment-connections','theme']) {
    errors=[];
    await page.goto(`http://localhost:5175/#${key}`,{waitUntil:'domcontentloaded'});
    await page.locator('nav').first().waitFor({timeout:15000});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForTimeout(1400);
    const text=await page.locator('body').innerText();
    const alerts=text.match(/Algo deu errado|Tentar novamente|Erro ao carregar|Falha ao carregar|Cannot read[^\n]*|\.map is not a function/g)||[];
    if(!errors.length&&!alerts.length) {
      await page.screenshot({path:path.join(output,`dashboard-${key}@2x.png`),type:'png',scale:'device',animations:'disabled'});
    } else {
      await page.screenshot({path:path.join(process.env.TEMP,`zyon-capture-failed-${key}.png`)});
    }
    report.push({key,captured:!errors.length&&!alerts.length,alerts,errors});
  }
  await browser.close();
  console.log(JSON.stringify({report,unmapped:[...unknown]},null,2));
  if(report.some(r=>!r.captured)) process.exitCode=1;
})().catch(e=>{console.error(e);process.exit(1)});
