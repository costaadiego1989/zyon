import type { ActiveJourney, ActiveJourneys, SalesJourneyFunnel } from "@zyon/shared-types";
import { Button } from "../../../components/Button.js";
import { DataPanel } from "../../../components/DataPanel.js";
type ActivityProps = {
  activity: ActiveJourneys | null;
  origins?: SalesJourneyFunnel["origins"];
  error: string | null;
  onPage: (page: number) => void;
  retry: () => void;
};

const stages = {
  entry: "Entrada", product_viewed: "Produto consultado", cart_added: "Adição ao carrinho",
  checkout_started: "Checkout iniciado", payment_selected: "Pagamento selecionado",
  payment_confirmed: "Pagamento confirmado",
};
const channels = { storefront: "Storefront", whatsapp: "WhatsApp", unknown: "Canal não identificado" };
const hour = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", {
  timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit",
});

function EntryOrigin({ session, origins }: { session: ActiveJourney; origins: NonNullable<ActivityProps["origins"]> }) {
  const { campaignId, adId } = session;
  if (!campaignId) return <>Origem não identificada</>;
  const source = origins.find(entry => entry.campaignId === campaignId && entry.adId === adId);
  return <>
    <div>{source?.campaignName ?? "Campanha"} · ID {campaignId}</div>
    <div>{adId ? (source?.adName ?? "Anúncio") + " · ID " + adId : "Anúncio não identificado"}</div>
  </>;
}

export function ActiveSessionsList(props: ActivityProps) {
  const { activity, error, onPage, retry } = props;
  const range = activity?.window;
  return <section aria-label="Sessões ativas" className="journey-activity">
    <DataPanel title={range ? "Sessões ativas · " + range.minutes + " min" : "Sessões ativas"}
      page={activity?.page} pageSize={activity?.pageSize} total={activity?.total} onPageChange={onPage}>
      {error ? <div role="alert">{error} <Button variant="outline" onClick={retry}>Atualizar sessões</Button></div>
        : !activity || !range ? <p role="status">Carregando sessões…</p>
        : <>
          <p>{hour(range.from)} a {hour(range.to)} (Brasília) · A janela acompanha os filtros de origem, independentemente do período.</p>
          {activity.sessions.length === 0 ? <p>Nenhuma sessão ativa neste recorte.
            {activity.page > 1 && <Button variant="ghost" onClick={() => onPage(1)}>Voltar ao início</Button>}
          </p> :
            <div className="journey-table" role="region" tabIndex={0} aria-label="Atividade recente">
              <table>
                <thead><tr><th>Entrada</th><th>Etapa</th>{props.origins && <th>Origem publicitária</th>}<th>Última atividade</th><th>Risco de abandono</th></tr></thead>
                <tbody>{activity.sessions.map(session => (
                  <tr key={session.journeyId}>
                    <td>{channels[session.entryChannel]}</td>
                    <td>{stages[session.stage]}</td>
                    {props.origins && <td><EntryOrigin session={session} origins={props.origins}/></td>}
                    <td>{hour(session.lastActivityAt)}</td>
                    <td>{session.abandonmentScore == null ? "—" : Math.round(session.abandonmentScore * 100) + "%"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>}
        </>}
    </DataPanel>
  </section>;
}
