const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
exports.render = async (t, name, props, dependencies = []) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:360,height:720}});
  page.setDefaultTimeout(3500);
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
  await page.setContent('<div id="root"></div><button>Pagar</button>');
  for(const pkg of ['react','react-dom']) await page.addScriptTag({path:path.join(path.dirname(require.resolve(pkg+'/package.json')), 'umd',pkg+'.development.js')});
  await page.evaluate(() => {
    window.modules = {react:React, 'react/jsx-runtime':{jsx:React.createElement,jsxs:React.createElement}};
    window.require = id => modules[id];
  });
  for(const file of [...dependencies,name]){
    const source = file === 'RuleNotices' ? '../src/components/blocks/' : '../../widget_v2/src/components/';
    const js = ts.transpileModule(fs.readFileSync(path.resolve(__dirname,source+file+'.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
    await page.addScriptTag({content:'(function(exports){'+js+'})(modules["./'+file+'"]={})'});
  }
  await page.evaluate(([name,props])=>{
    const root=ReactDOM.createRoot(document.querySelector('#root'));
    window.responses=[];
    window.show = data=>ReactDOM.flushSync(()=>root.render(React.createElement(modules['./'+name].default,{...data,respond:async (...args)=>{responses.push(args)}})));
    show(props);
  },[name,props]);
  return page;
};
