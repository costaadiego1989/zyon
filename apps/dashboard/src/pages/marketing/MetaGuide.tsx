import React, { useId, useState } from "react";
import { Headphones, KeyRound, Megaphone, PackageCheck } from "lucide-react";
import { brazilRates, CategoryEstimate, RateSource } from "./CampaignEstimate.js";
import { marketingCents, marketingMoney } from "./marketing-format.js";
import "./meta-guide.css";

const categories = [
  {
    key: "marketing", label: "Marketing", Icon: Megaphone,
    goal: "Divulgar uma oferta",
    example: "Envie cupons, lançamentos ou lembretes de carrinho a quem autorizou promoções.",
    cost: "A cobrança também se aplica durante o atendimento.",
  },
  {
    key: "utility", label: "Utilidade", Icon: PackageCheck,
    goal: "Atualizar um pedido",
    example: "Confirme um pagamento ou envie o rastreio de uma compra, sem incluir ofertas.",
    cost: "Inclui a janela de 24 horas. Pode haver desconto por volume.",
  },
  {
    key: "authentication", label: "Autenticação", Icon: KeyRound,
    goal: "Confirmar a identidade",
    example: "Envie um código de uso único para validar um acesso ou uma transação.",
    cost: "A tarifa pode variar com o volume de códigos entregues.",
  },
  {
    key: "service", label: "Atendimento", Icon: Headphones,
    goal: "Responder a uma dúvida",
    example: "Responda sobre estoque, medidas ou prazos em até 24 horas após a última mensagem do cliente.",
    cost: "As primeiras 1.000 mensagens por número são grátis a cada mês.",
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
  return (
    <section id={id} role="tabpanel" aria-labelledby={id + "-tab"} className="meta-guide">
      <header className="marketing-section-heading">
        <div>
          <h2>Quanto a Meta cobra no WhatsApp?</h2>
          <p>Escolha o objetivo da mensagem para simular o custo. As campanhas desta página usam a categoria Marketing.</p>
        </div>
        <RateSource />
      </header>
      <div className="meta-guide__cards" role="radiogroup" aria-label="Objetivo da mensagem">
        {categories.map(category => (
          <label key={category.key} className="meta-guide__card">
            <input type="radio" name={group} value={category.key} checked={selected === category}
              onChange={() => { setSelected(category); }} />
            <span className="meta-guide__category"><category.Icon size={18} aria-hidden="true" />{category.label}</span>
            <span className="meta-guide__rate">
              <span className="meta-guide__price">R$ {brazilRates[category.key]}</span>
              <span>por mensagem{category.key === "service" ? " após a franquia" : " entregue"}</span>
            </span>
            <strong>{category.goal}</strong>
            <span>{category.example}</span>
            <span className="meta-guide__cost">{category.cost}</span>
          </label>
        ))}
      </div>
      <section className="meta-guide__estimate" aria-labelledby={group + "-estimate"}>
        <h3 id={group + "-estimate"}>Estimativa de {selected.label.toLocaleLowerCase("pt-BR")}</h3>
        <CategoryEstimate key={selected.key} rate={brazilRates[selected.key]} service={selected.key === "service"} />
      </section>
      <div className="meta-guide__notes">
        <p><strong>Pedido com cupom?</strong> Se incluir uma promoção no aviso de entrega, escolha Marketing. A Meta confirma a categoria do modelo.</p>
        <p><strong>Veio de um anúncio?</strong> Se o cliente iniciar a conversa por um anúncio de WhatsApp ou botão elegível do Facebook e você responder em até 24 horas, a Meta oferece 72 horas sem tarifa de mensagem. O anúncio tem orçamento próprio.</p>
      </div>
    </section>
  );
}
