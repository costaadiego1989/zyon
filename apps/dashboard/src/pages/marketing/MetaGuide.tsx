import React, { useId, useState } from "react";
import { ExternalLink, Headphones, KeyRound, Megaphone, PackageCheck } from "lucide-react";
import { WHATSAPP_META_PRICING_URL } from "../../lib/whatsapp-billing.js";
import { marketingCents, marketingMoney } from "./marketing-format.js";
import "./meta-guide.css";

const categories = [
  {
    key: "marketing", label: "Marketing", Icon: Megaphone,
    goal: "Divulgar uma oferta",
    example: "Envie cupons, lançamentos ou lembretes de carrinho a quem autorizou promoções.",
    cost: "Por mensagem entregue, mesmo durante o atendimento.",
  },
  {
    key: "utility", label: "Utilidade", Icon: PackageCheck,
    goal: "Atualizar um pedido",
    example: "Confirme um pagamento ou envie o rastreio de uma compra, sem incluir ofertas.",
    cost: "Grátis nas 24 horas após a mensagem do cliente. Depois, por entrega.",
  },
  {
    key: "authentication", label: "Autenticação", Icon: KeyRound,
    goal: "Confirmar a identidade",
    example: "Envie um código de uso único para validar um acesso ou uma transação.",
    cost: "Por código entregue. A tarifa pode variar com o volume.",
  },
  {
    key: "service", label: "Atendimento", Icon: Headphones,
    goal: "Responder a uma dúvida",
    example: "Responda sobre estoque, medidas ou prazos depois que o cliente escrever.",
    cost: "Grátis nas 24 horas após a última mensagem do cliente.",
  },
] as const;

export function CampaignCapacity({ budget, unit }: { budget: string; unit: string }) {
  const limit = marketingCents(budget);
  const price = marketingCents(unit);
  const count = limit && price ? Math.floor(limit / price) : 0;
  return <output className="campaign-capacity" aria-live="polite">
    {!limit || !price ? "Preencha os dois valores para ver quantas mensagens cabem no limite."
      : count === 0 ? "O limite é menor que o custo de uma mensagem."
      : <>Com {marketingMoney(limit)} a {marketingMoney(price)} por mensagem, cabem até <strong>
        {count.toLocaleString("pt-BR")} {count === 1 ? "mensagem" : "mensagens"}</strong>. O público aprovado precisa caber nesse limite.</>}
  </output>;
}

export function MetaGuide({ id }: { id: string }) {
  const group = useId();
  const [selected, setSelected] = useState<(typeof categories)[number]>(categories[0]);
  const [quantity, setQuantity] = useState("100");
  const [rate, setRate] = useState("");
  const [inWindow, setInWindow] = useState(false);
  const free = selected.key === "service" || (selected.key === "utility" && inWindow);
  const validCount = /^[1-9]\d{0,5}$/.test(quantity);
  const validRate = /^\d{1,3}([.,]\d{1,6})?$/.test(rate) && Number(rate.replace(",", ".")) > 0;
  const [whole, fraction = ""] = rate.split(/[,.]/);
  const millionths = validRate ? Number(whole + fraction.padEnd(6, "0")) : 0;
  const cents = Math.round(Number(quantity) * millionths / 10000);
  return (
    <section id={id} role="tabpanel" aria-labelledby={id + "-tab"} className="meta-guide">
      <header className="marketing-section-heading">
        <div>
          <h2>Quanto a Meta cobra no WhatsApp?</h2>
          <p>Escolha o objetivo da mensagem para simular o custo. As campanhas desta página usam a categoria Marketing.</p>
        </div>
        <a href={WHATSAPP_META_PRICING_URL} target="_blank" rel="noopener noreferrer">
          Ver tarifas da Meta <ExternalLink size={15} aria-hidden="true" />
        </a>
      </header>
      <div className="meta-guide__cards" role="radiogroup" aria-label="Objetivo da mensagem">
        {categories.map(category => (
          <label key={category.key} className="meta-guide__card">
            <input type="radio" name={group} value={category.key} checked={selected === category}
              onChange={() => { setSelected(category); setRate(""); setInWindow(false); }} />
            <span className="meta-guide__category"><category.Icon size={18} aria-hidden="true" />{category.label}</span>
            <strong>{category.goal}</strong>
            <span>{category.example}</span>
            <span className="meta-guide__cost">{category.cost}</span>
          </label>
        ))}
      </div>
      <section className="meta-guide__estimate" aria-labelledby={group + "-estimate"}>
        <h3 id={group + "-estimate"}>Estimativa de {selected.label.toLocaleLowerCase("pt-BR")}</h3>
        {selected.key === "utility" && <label className="meta-guide__window">
          <input type="checkbox" checked={inWindow} onChange={event => setInWindow(event.target.checked)} />
          O cliente escreveu nas últimas 24 horas
        </label>}
        <div className="meta-guide__inputs">
          {!free && <>
            <label>Mensagens entregues
              <input inputMode="numeric" value={quantity} onChange={e => setQuantity(e.target.value)}
                aria-invalid={!validCount} aria-describedby={group + "-hint"} />
            </label>
            <label>Tarifa por entrega (R$)
              <input inputMode="decimal" placeholder="Informe a tarifa" value={rate} onChange={e => setRate(e.target.value)}
                aria-invalid={!!rate && !validRate} aria-describedby={group + "-hint"} />
            </label>
          </>}
          <output aria-live="polite">Total estimado da Meta
            <strong>{free ? marketingMoney(0) : validCount && validRate
              ? cents === 0 ? "Menos de R$ 0,01" : marketingMoney(cents) : "—"}</strong>
          </output>
        </div>
        <p id={group + "-hint"}>{free
          ? "Cada nova mensagem do cliente renova o prazo de 24 horas. Fora desse prazo, use um modelo aprovado pela Meta."
          : !validCount ? "Informe uma quantidade inteira de 1 a 999.999."
          : rate && !validRate ? "Use uma tarifa positiva em reais, com até três dígitos inteiros e seis casas decimais."
          : "Consulte a tarifa da categoria para o país do destinatário e informe o valor em reais. A estimativa considera apenas as entregas cobradas, sem taxas do provedor."}</p>
      </section>
      <div className="meta-guide__notes">
        <p><strong>Pedido com cupom?</strong> Se incluir uma promoção no aviso de entrega, escolha Marketing. A Meta confirma a categoria do modelo.</p>
        <p><strong>Veio de um anúncio?</strong> Se o cliente iniciar a conversa por um anúncio de WhatsApp ou botão elegível do Facebook e você responder em até 24 horas, a Meta oferece 72 horas sem tarifa de mensagem. O anúncio tem orçamento próprio.</p>
      </div>
    </section>
  );
}
