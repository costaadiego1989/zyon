// @vitest-environment jsdom
import {expect,it,vi} from 'vitest';
import {ui} from '../meta-ads-agent/test-helpers.js';
import {CrossSellPage} from './CrossSellPage.js';
import {DashboardHttpError} from '../../api/http/error.js';
const api={getCrossSellConfig:vi.fn(),putCrossSellConfig:vi.fn(),listCoupons:vi.fn()};
vi.mock('../../hooks/useApi.js',()=>({useApi:()=>api}));
vi.mock('../../components/Toast.js',()=>({showToast:vi.fn()}));
it('XSL-03/04 preserves a choice on error and restores saved code after reopening',async()=>{
 api.getCrossSellConfig.mockResolvedValue({enabled:true,strategies:['same_category'],discount:{enabled:true,mode:'coupon'}});
 api.listCoupons.mockResolvedValue([{code:'SAVE',isActive:true}]);
 api.putCrossSellConfig.mockRejectedValueOnce(new DashboardHttpError(400,'cross_sell_coupon_unavailable')).mockImplementation(async config=>{api.getCrossSellConfig.mockResolvedValue(config);return config;});
 const v=ui();
 try {
  await v.render(<CrossSellPage context="store"/>);
  await v.change("Código do cupom","SAVE");
  await v.click(" Salvar sugestões");
  expect(v.container.textContent).toContain('Confira a validade');
  await v.click(" Salvar sugestões");
  await v.render(null);
  await v.render(<CrossSellPage context="store"/>);
  expect(v.container.querySelector('.cfg-editor-coupon select')).toHaveProperty('value','SAVE');
 } finally {await v.close();}
});
