// @vitest-environment jsdom
import {expect,it,vi} from 'vitest';
import {ui} from '../../meta-ads-agent/test-helpers.js';
import {CouponPicker} from './CouponPicker.js';
const api={listCoupons:vi.fn()};
vi.mock('../../../hooks/useApi.js',()=>({useApi:()=>api}));
it('XSL-02 filters eligible codes and retains the selection during search',async()=>{
 api.listCoupons.mockResolvedValue([{code:'ABC'},{code:'XYZ'},{code:'OLD',expiresAt:'2020-01-01'},{code:'USED',maxUses:2,usedCount:2},{code:'LATER',startsAt:'2099-01-01'}].map(c=>({...c,isActive:true})));
 const v=ui(),onChange=vi.fn();
 try {
  await v.render(<CouponPicker searchable value="ABC" onChange={onChange}/>);
  expect(v.container.textContent).not.toMatch(/OLD|USED|LATER/);
  await v.change("Pesquisar cupom","ab");
  expect(v.container.textContent).not.toContain("XYZ");
  await v.change("Pesquisar cupom","xy");
  expect(v.container.textContent).toContain("ABC");
  await v.change("Código do cupom","XYZ");
  expect(onChange).toHaveBeenCalledWith("XYZ");
 } finally {await v.close();}
});
