import React,{useEffect,useState} from "react";
import {ToggleSwitch} from "../../components/ToggleSwitch.js";
import {ArrowUp,ArrowDown,X} from "lucide-react";
import {dashboardJson} from "../../api/http/client.js";
import {DataPanel} from "../../components/DataPanel.js";
import {Button} from "../../components/Button.js";
import type {TeamMember} from "../useTeamPage.js";
import "./sales.css";

type Entry={id:string;paused:boolean;rateBps:number|null};
type Policy={enabled:boolean;version:number;mode:string;members:Entry[];rateBps:number;lastSellerId?:string|null};
export function RotationPanel({merchantId,base,team}:{merchantId:string;base:string;team:TeamMember[]}){
  const [draft,set]=useState<Policy>(),[busy,setBusy]=useState(false),[message,note]=useState(""),[attempt,reload]=useState(0);
  const path="/merchants/"+encodeURIComponent(merchantId)+"/sales/policy";
  useEffect(()=>{
    let live=true;
    dashboardJson<Policy>(base,path).then(p=>{if(live){set(p);note("")}}).catch(()=>{if(live)note("Não foi possível carregar o rodízio.")});
    return ()=>{live=false};
  },[base,path,attempt]);
  if(!draft)return <p role="status">{message||"Carregando rodízio…"} {message&&<Button variant="outline" onClick={()=>reload(attempt+1)}>Recarregar</Button>}</p>;
  const sellers=new Map(team.filter(m=>m.role==="SELLER").map(m=>[m.userId,m.email]));
  const members=draft.members.filter(m=>sellers.has(m.id));
  const update=(patch:Partial<Policy>)=>{set({...draft,...patch});note("")};
  const edit=(index:number,patch:Partial<Entry>)=>update({members:members.map((m,i)=>index===i?{...m,...patch}:m)});
  const move=(i:number,j:number)=>{const list=members.slice();[list[i],list[j]]=[list[j],list[i]];update({members:list})};
  const start=draft.members.findIndex(m=>m.id===draft.lastSellerId)+1;
  const next=[...draft.members.slice(start),...draft.members.slice(0,start)].find(m=>!m.paused&&sellers.has(m.id));
  return <DataPanel title="Rodízio de vendas" trailing={<span className="badge">{draft.enabled?"Ativo":"Desativado"}</span>}>
    <form className="sales-settings" onSubmit={async ev=>{
      ev.preventDefault();if(busy)return;setBusy(true);
      try{
        const {version,rateBps,enabled,mode}=draft;
        const saved=await dashboardJson<Policy>(base,path,{method:"PUT",jsonBody:{version,rateBps,enabled,mode,members}});
        set(saved);note("Rodízio salvo.");
      }catch{note("Não foi possível salvar. Recarregue e confira os dados da equipe.")}finally{setBusy(false)}
    }}>
      <fieldset disabled={busy}>
        <div className="sales-line">
          <div className="sales-switch"><ToggleSwitch id="rotation-enabled" checked={draft.enabled} onChange={enabled=>update({enabled})}/><label htmlFor="rotation-enabled">Ativar rodízio</label></div>
          <label>Modelo de distribuição <select className="admin-role-select" value={draft.mode} onChange={e=>update({mode:e.target.value})}><option value="traditional">Tradicional</option><option value="hybrid">Híbrido</option></select></label>
          <label>Comissão padrão (%) <input required type="number" min="0" max="100" step=".01" value={Number.isNaN(draft.rateBps)?"":draft.rateBps/100} onChange={e=>update({rateBps:Math.round(e.target.valueAsNumber*100)})}/></label>
        </div>
        <p className="admin-help">{draft.mode==="hybrid"?"Vendas assistidas são atribuídas ao vendedor que respondeu primeiro, sem consumir a próxima vez.":"Toda venda elegível segue a ordem da equipe."} A comissão incide sobre os produtos após descontos e cashback, sem frete nem taxa.</p>
        {!sellers.size&&<p>Convide alguém com a função Vendedor para começar.</p>}
        {members.map((m,i)=>{
          const email=sellers.get(m.id)!;
          return <div className="sales-line sales-member" key={m.id}>
            <strong>{i+1}. {email}</strong>
            <label><input aria-label={"Comissão de "+email} type="number" min="0" max="100" step=".01" placeholder={String(draft.rateBps/100)} value={m.rateBps==null?"":m.rateBps/100} onChange={e=>edit(i,{rateBps:e.target.value===""?null:Math.round(e.target.valueAsNumber*100)})}/> %</label>
            <div className="sales-switch"><ToggleSwitch id={"pause-"+m.id} checked={m.paused} onChange={paused=>edit(i,{paused})}/><label htmlFor={"pause-"+m.id}>Pausar<span className="sr-only"> {email}</span></label></div>
            <div>{[[-1,"Subir"],[1,"Descer"],[0,"Retirar"]].map(([n,title])=><Button variant="ghost" type="button" key={title} aria-label={title+" "+email} disabled={i+Number(n)<0||i+Number(n)>=members.length} onClick={()=>n?move(i,i+Number(n)):update({members:members.filter(x=>x.id!==m.id)})}>{n===0?<X size={16}/>:n===1?<ArrowDown size={16}/>:<ArrowUp size={16}/>}</Button>)}</div>
          </div>;
        })}
        <div className="sales-line">{[...sellers].filter(([id])=>!members.some(m=>m.id===id)).map(([id,email])=><Button key={id} type="button" variant="outline" onClick={()=>update({members:[...members,{id,paused:false,rateBps:null}]})}>Incluir {email}</Button>)}</div>
        <div className="sales-line"><span>{!draft.enabled?"Distribuição desligada":next?"Próxima venda automática · "+sellers.get(next.id):"Sem vendedores disponíveis para receber comissão"}</span>
          <Button type="submit" loading={busy}>Salvar rodízio</Button>
          {message&&<span role="status">{message}</span>}{message.startsWith("Não")&&<Button type="button" variant="outline" onClick={()=>reload(attempt+1)}>Recarregar</Button>}
        </div>
      </fieldset>
    </form>
  </DataPanel>;
}