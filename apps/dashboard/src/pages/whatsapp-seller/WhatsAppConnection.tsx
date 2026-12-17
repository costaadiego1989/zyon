import React, { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleCheck,
  CreditCard,
  ExternalLink,
  FileText,
  Loader2,
  MessageCircle,
  Pause,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { Button } from "../../components/Button.js";
import { ConfirmDialog } from "../../components/ConfirmDialog.js";
import { WhatsAppBrandIcon } from "../../components/WhatsAppBrandIcon.js";
import { WHATSAPP_META_BILLING_URL } from "../../lib/whatsapp-billing.js";
import { formatWhatsAppPhone } from "../../utils/masks.js";
import {
  isWhatsAppPending,
  type useWhatsAppSellerPage,
} from "./useWhatsAppSellerPage.js";
import "./whatsapp-connection.css";

type Connection = ReturnType<typeof useWhatsAppSellerPage>;
type Props = {
  vm: Connection;
  shop: string;
  navigate?: (tab: "templates" | "conversations") => void;
};
const manager = "https://business.facebook.com/wa/manage/phone-numbers/";

function ConnectionSteps({ stage }: { stage: "start" | "meta" | "confirm" }) {
  const steps = [
    ["Abra a janela da Meta", "Entre com o Facebook que administra a empresa."],
    [
      "Escolha a empresa e o número",
      "Confira os dados da loja e siga as instruções de verificação.",
    ],
    ["Volte para a Zyon", "Aguarde a confirmação e teste o atendimento."],
  ];
  const current = stage === "start" ? 0 : stage === "meta" ? 1 : 2;
  return (
    <ol className="wa-connect__steps" aria-label="Etapas da conexão">
      {steps.map(([title, text], index) => (
        <li key={title} aria-current={current === index ? "step" : undefined}>
          <span aria-hidden="true">
            {index < current ? <Check size={16} /> : index + 1}
          </span>
          <div>
            <strong>{title}</strong>
            <p>{text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Disconnect({
  vm,
  pending = false,
}: {
  vm: Connection;
  pending?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const action = pending ? "Interromper conexão" : "Desconectar da loja";
  return (
    <>
      <Button
        variant="ghost"
        disabled={vm.saving}
        onClick={() => setOpen(true)}
      >
        <Unplug size={15} aria-hidden="true" />
        {action}
      </Button>
      <ConfirmDialog
        open={open}
        title={action + "?"}
        confirmLabel={action}
        description="O atendimento por este número ficará indisponível na Zyon. Para voltar a atender, você precisará conectar o número novamente. A conta da empresa na Meta será mantida."
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false);
          void vm.handleDisconnect();
        }}
      />
    </>
  );
}

function deadlineLabel(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
  }) + " (Brasília)";
}

function Authorization({ vm }: { vm: Connection }) {
  const date = deadlineLabel(vm.config?.authorizationExpiresAt);
  if (vm.config?.provider !== "META_CLOUD") return null;
  if (!date) return <p>Prazo da autorização não informado pela Meta.</p>;
  const busy = vm.awaitingAuthorization || vm.submitting || vm.confirmationUnknown;
  const action = busy || !vm.settings?.configured ? setupView(vm).action : vm.sdkFailed ? "sdk" : "renew";
  return (
    <div className="wa-connect__authorization" data-due={vm.renewalDue}>
      <strong>{vm.renewalDue ? "Renove até " : "Autorização válida até "}{date}</strong>
      <p>A Meta limita o prazo de envio em nome da loja. Depois dessa data, as mensagens podem chegar sem que a Zyon consiga responder.</p>
      {vm.renewalDue && <>
        <p>{busy || !vm.settings?.configured ? setupView(vm).title : "Confirme a mesma empresa e o mesmo número na Meta. Não desconecte o WhatsApp antes de renovar."}</p>
        <div className="wa-connect__actions">
          {action === "renew" ? (
            <Button onClick={vm.handleEmbeddedSignup} disabled={vm.saving || !vm.sdkReady} loading={!vm.sdkReady}>
              Renovar autorização <ExternalLink size={16} aria-hidden="true" />
            </Button>
          ) : <SetupActions vm={vm} action={action} />}
        </div>
      </>}
    </div>
  );
}

function Connected({ vm, navigate, shop }: Props) {
  const { enabled, whatsappNumber } = vm.config!;
  const digits = whatsappNumber?.replace(/\D/g, "") ?? "";
  const phone = formatWhatsAppPhone(whatsappNumber);
  const testLink = /^[1-9]\d{7,14}$/.test(digits)
    ? "https://wa.me/" + digits
    : null;
  return (
    <>
      <div className="wa-connect__body">
        <div className="wa-connect__main">
          <div className="wa-connect__identity">
            <WhatsAppBrandIcon size={36} />
            <div>
              <strong>{shop}</strong>
              <span
                className="wa-connect__state"
                data-live={enabled}
                role="status"
              >
                {enabled ? <CircleCheck size={15} /> : <Pause size={15} />}
                {enabled ? "WhatsApp Business ativo" : "Atendimento pausado"}
              </span>
            </div>
          </div>
          <p className="wa-connected-number">{phone || "Número conectado"}</p>
          <p>
            {enabled
              ? "As mensagens chegam por este número. Quando alguém pedir ajuda à equipe, a conversa aparecerá na fila de atendimento."
              : "O número continua conectado. Habilite o canal para voltar a receber novos atendimentos."}
          </p>
          <Authorization vm={vm} />
          {vm.connectError && <p role="alert">{vm.connectError}</p>}
          <div className="wa-connect__actions">
            {enabled && navigate && (
              <Button onClick={() => navigate("conversations")}>
                <MessageCircle size={16} />
                Abrir fila de atendimento
              </Button>
            )}
            {(!enabled || navigate) && (
              <Button
                variant={enabled ? "outline" : "primary"}
                disabled={vm.saving}
                onClick={() => vm.handleToggleEnabled(!enabled)}
              >
                {enabled ? "Pausar canal" : "Habilitar canal"}
              </Button>
            )}
          </div>
        </div>
        {enabled && (
          <div className="wa-connect__test">
            {testLink && (
              <QRCodeSVG
                className="wa-connect__qr"
                value={testLink}
                level="M"
                size={148}
                marginSize={4}
                title="Abrir uma conversa com a loja no WhatsApp"
              />
            )}
            <div>
              <h3>Teste com outro celular</h3>
              <p>
                {testLink
                  ? "Leia o QR Code com outro celular e envie um “Oi” para conferir a resposta da loja."
                  : "Envie um “Oi” de outro número para conferir a resposta da loja."}
              </p>
              {testLink && (
                <a href={testLink} target="_blank" rel="noopener noreferrer">
                  Abrir conversa de teste <ArrowUpRight size={16} />
                </a>
              )}
              {testLink && <small>Você decide quando enviar.</small>}
            </div>
          </div>
        )}
      </div>
      {navigate && (
        <div className="wa-connect__manage">
          <Button variant="outline" loading={vm.saving} onClick={vm.refresh}>
            {!vm.saving && <RefreshCw size={15} />}Atualizar conexão
          </Button>
          <Disconnect vm={vm} />
        </div>
      )}
    </>
  );
}

function setupView(vm: Connection) {
  const config = vm.config!;
  const pending = isWhatsAppPending(config.status);
  const retry = ["inactive", "error"].includes(config.status);
  const open = retry || config.status === "disconnected" || config.status === "expired";
  const refresh = { action: "load", stage: null, copy: null } as const;
  if (vm.awaitingAuthorization)
    return {
      action: "cancel",
      stage: "meta",
      title: "Continue na janela da Meta",
      copy: "Selecione a empresa e confirme o número. Deixe esta página aberta para receber a confirmação.",
    } as const;
  if (vm.confirmationUnknown)
    return { ...refresh, title: "Confira se a conexão foi concluída" };
  if (config.onboardingError === "WHATSAPP_CONNECTION_REVIEW_REQUIRED")
    return { ...refresh, title: "A conexão anterior precisa de revisão" };
  if (pending || vm.submitting)
    return {
      action: vm.submitting ? "saving" : "pending",
      stage: "confirm",
      title: vm.connectError ? "Ativação pendente" : "Confirmando a conexão",
      copy: vm.connectError
        ? null
        : "Aguarde a confirmação da Meta. A Zyon verifica o estado automaticamente enquanto esta tela estiver aberta.",
    } as const;
  if (!vm.settings)
    return {
      ...refresh,
      title: "Não foi possível preparar a conexão",
      copy: "Atualize o estado para tentar abrir a Meta novamente.",
    };
  if (!vm.settings.configured)
    return {
      ...refresh,
      title: "Conexão em preparação",
      copy: "A integração ainda não está disponível para esta loja. Você pode continuar usando o painel e voltar depois.",
    };
  if (!open)
    return {
      action: "refresh",
      stage: null,
      title: "Confira o estado do canal",
      copy: "Consulte a conexão antes de fazer alterações.",
    } as const;
  if (vm.sdkFailed)
    return {
      action: "sdk",
      stage: "start",
      title: "A janela da Meta não carregou",
      copy: "Confira se o navegador permite carregar o Facebook e tente novamente.",
    } as const;
  if (config.status === "expired")
    return {
      action: "connect", stage: "start",
      title: "Autorização do WhatsApp vencida",
      copy: "A Meta exige uma nova autorização para enviar mensagens pela loja. Selecione a mesma empresa e o mesmo número para voltar a responder pela Zyon.",
    } as const;
  if (retry)
    return {
      action: "reconnect",
      stage: "start",
      title: "Reconecte o WhatsApp da loja",
      copy: vm.connectError
        ? null
        : "O atendimento está inativo. Use a conta da empresa vinculada a este número para retomar a conexão.",
    } as const;
  return {
    action: "connect",
    stage: "start",
    title: "Conecte o WhatsApp da loja",
    copy: "Tenha o celular da loja em mãos e acesso à conta que administra a empresa na Meta.",
  } as const;
}

function SetupActions({
  vm,
  action,
}: {
  vm: Connection;
  action: ReturnType<typeof setupView>["action"];
}) {
  if (action === "cancel")
    return (
      <Button variant="outline" onClick={vm.cancelSignup}>
        Cancelar
      </Button>
    );
  if (action === "saving")
    return (
      <span role="status">
        <Loader2 size={16} className="spin" /> Salvando conexão…
      </span>
    );
  if (action === "load")
    return (
      <Button onClick={vm.load}>
        <RefreshCw size={16} />
        Atualizar estado
      </Button>
    );
  return (
    <>
      {action === "sdk" && (
        <Button onClick={vm.retrySdk}>
          <RefreshCw size={16} />
          Tentar carregar a Meta
        </Button>
      )}
      {(action === "connect" || action === "reconnect") && (
        <Button
          onClick={vm.handleEmbeddedSignup}
          disabled={vm.saving || !vm.sdkReady}
          loading={!vm.sdkReady}
        >
          {vm.sdkReady ? (
            <>
              {vm.config?.status === "expired" ? "Reconectar WhatsApp" : "Conectar WhatsApp pela Meta"} <ExternalLink size={16} />
            </>
          ) : (
            "Preparando conexão…"
          )}
        </Button>
      )}
      {(action === "reconnect" ||
        action === "refresh" ||
        action === "pending") && (
        <Button
          variant={action === "reconnect" ? "outline" : "primary"}
          loading={vm.saving}
          onClick={vm.refresh}
        >
          {!vm.saving && <RefreshCw size={15} />}Atualizar estado
        </Button>
      )}
      {action === "pending" && <Disconnect vm={vm} pending />}
    </>
  );
}

function Setup({ vm, shop }: Props) {
  const config = vm.config!;
  const { title, copy, stage, action } = setupView(vm);
  const number = formatWhatsAppPhone(config.whatsappNumber);
  const waiting = action === "cancel";
  const showError = !waiting && !vm.submitting && vm.connectError;
  return (
    <div className="wa-connect__body">
      <div className="wa-connect__main">
        <div className="wa-connect__identity">
          <WhatsAppBrandIcon size={32} />
          <strong>{shop}</strong>
        </div>
        <div role="status">
          <h2>{title}</h2>
          {number && (action === "reconnect" || action === "pending") && (
            <strong>{number}</strong>
          )}
          {config.status === "expired" && deadlineLabel(config.authorizationExpiresAt) && (
            <strong>Venceu em {deadlineLabel(config.authorizationExpiresAt)}</strong>
          )}
          {copy && <p>{copy}</p>}
          {vm.cancelled && (
            <p>
              Autorização cancelada. Você pode tentar de novo quando quiser.
            </p>
          )}
        </div>
        {showError && <p role="alert">{showError}</p>}
        {(vm.connectErrorCode === "2388386" ||
          config.onboardingError === "META_REGISTRATION_FAILED") && (
          <a href={manager} target="_blank" rel="noopener noreferrer">
            Ver números na Meta <ExternalLink size={14} />
          </a>
        )}
        <div className="wa-connect__actions whatsapp-seller__setup-action">
          <SetupActions vm={vm} action={action} />
        </div>
        {(stage === "start" || waiting) && (
          <details>
            <summary>
              <ChevronDown size={16} />
              {waiting
                ? "A janela não abriu?"
                : "Já uso o WhatsApp Business no celular"}
            </summary>
            <p>
              {waiting
                ? "Permita pop-ups para este painel no navegador. Em seguida, cancele a tentativa aqui e clique em conectar novamente."
                : "Se a Meta oferecer a opção de manter o aplicativo conectado, escolha essa opção para continuar usando o celular. Se ela não aparecer, pare antes de migrar ou remover o número."}
            </p>
          </details>
        )}
      </div>
      {stage && <ConnectionSteps stage={stage} />}
    </div>
  );
}

export function WhatsAppConnection(props: Props) {
  const { vm, navigate } = props;
  if (vm.loading)
    return (
      <div
        role="status"
        className="wa-connect__loading"
        aria-label="Consultando conexão"
      >
        <span />
        <span />
      </div>
    );
  if (!vm.config)
    return (
      <div className="wa-connect" role="alert">
        <div className="wa-connect__main">
          <h2>Não foi possível consultar o WhatsApp</h2>
          <p>
            Confira sua internet e tente carregar os dados da loja novamente.
          </p>
          <Button variant="outline" onClick={vm.load}>
            Tentar novamente
          </Button>
        </div>
      </div>
    );
  const active = vm.config.status === "active";
  return (
    <div className="wa-connect" data-compact={!navigate}>
      {active ? <Connected {...props} /> : <Setup {...props} />}
      {navigate && (
        <details className="wa-connect__help">
          <summary>
            <ChevronDown size={16} />
            {active
              ? "Modelos de mensagem e cobrança"
              : "O que acontece depois de conectar?"}
          </summary>
          <div>
            <div>
              <FileText size={18} />
              <p>
                Confirmações de pedido e recuperação de carrinho dependem de
                modelos aprovados pela Meta e da autorização do cliente.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate("templates")}
              >
                Ver modelos
              </Button>
            </div>
            <div>
              <CreditCard size={18} />
              <p>
                A Meta pode cobrar por mensagens. Confira o método de pagamento
                da empresa na conta correta.
              </p>
              <a
                href={WHATSAPP_META_BILLING_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Faturamento da Meta <ExternalLink size={14} />
              </a>
            </div>
          </div>
        </details>
      )}
    </div>
  );
}
