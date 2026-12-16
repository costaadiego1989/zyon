import { metaRejection } from "./meta-rejection.js";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { WhatsAppOutboundMessage, WhatsAppSenderPort, WhatsAppSendResult } from "../../domain/ports/whatsapp-sender.port.js";
import { WHATSAPP_CONFIG_REPOSITORY, type WhatsAppConfigRepository } from "../../domain/ports/whatsapp-config-repository.port.js";
import { connectedMetaCloudCredentials } from "../../domain/services/connected-meta-cloud-credentials.js";
import { whatsappE164 } from "../../domain/services/whatsapp-phone.js";
import { MetaCloudImageUploadAdapter } from "./meta-cloud-image-upload.adapter.js";
import type { StrictWhatsAppBinding, StrictWhatsAppResult } from "../../domain/ports/whatsapp-sender.port.js";
import { strictWhatsAppTransport } from "./strict-whatsapp-transport.js";
import { currentWhatsAppSubmissionScope, startWhatsAppRequest, type WhatsAppRequestScope } from "../../../../shared/whatsapp/whatsapp-automation-context.js";
import { operatorCredentialDigest } from "../../domain/services/whatsapp-operator-connection.js";

@Injectable()
export class MetaCloudSenderAdapter implements WhatsAppSenderPort {
  private readonly logger = new Logger(MetaCloudSenderAdapter.name);
  private readonly graph = "https://graph.facebook.com/v23.0";

  constructor(@Inject(WHATSAPP_CONFIG_REPOSITORY) private readonly configRepo: WhatsAppConfigRepository,
    @Optional() private readonly images?: MetaCloudImageUploadAdapter) {}

  async sendTextStrict(msg: WhatsAppOutboundMessage, binding: StrictWhatsAppBinding): Promise<StrictWhatsAppResult> {
    const config = await this.configRepo.findById(binding.configId);
    const credentials = connectedMetaCloudCredentials(config, binding.merchantId); const recipient = whatsappE164(msg.toNumber);
    if (!credentials || credentials.phoneNumberId !== binding.accountId || !recipient) return { status: "skipped", messageId: "" };
    return strictWhatsAppTransport("meta", `${this.graph}/${credentials.phoneNumberId}/messages`, { headers: { Authorization: `Bearer ${credentials.accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", to: recipient.slice(1), type: "text", text: { body: msg.text } }) });
  }

  async sendText(msg: WhatsAppOutboundMessage): Promise<WhatsAppSendResult> {
    const config = await this.findConfig(msg.deviceId);
    const credentials = config && connectedMetaCloudCredentials(config, config.merchantId);
    const recipient = whatsappE164(msg.toNumber);
    if (!credentials || !recipient) return { messageId: "", status: "failed" };
    const requestScope: WhatsAppRequestScope = { kind: "whatsapp", merchantId: config!.merchantId, configId: config!.id,
      deviceId: msg.deviceId, provider: "META_CLOUD", accountId: credentials.phoneNumberId, recipient,
      ...(currentWhatsAppSubmissionScope() ? { credentialDigest: operatorCredentialDigest(config!), messageId: msg.correlationId } : {}) };
    let body: string;
    try {
      body = JSON.stringify({ messaging_product: "whatsapp", to: recipient.slice(1), ...(msg.correlationId ? { biz_opaque_callback_data: msg.correlationId } : {}), ...await this.messagePayload(msg, credentials, requestScope) });
    } catch {
      return { messageId: "", status: "failed" };
    }
    try {
      const response = await startWhatsAppRequest(requestScope, () => fetch(`${this.graph}/${credentials.phoneNumberId}/messages`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${credentials.accessToken}`, "Content-Type": "application/json" },
        body,
      }));
      if (!response.ok) {
        this.logger.error("whatsapp_meta_rejected " + await metaRejection(response));
        return { messageId: "", status: response.status >= 500 || response.status === 408 ? "unknown" : "failed" };
      }
      const payload = await response.json().catch(() => ({})) as { messages?: Array<{ id?: unknown }> };
      const messageId = typeof payload.messages?.[0]?.id === "string" ? payload.messages[0].id : "";
      return messageId ? { messageId, status: "sent" } : { messageId: "", status: "unknown" };
    } catch {
      this.logger.error("Meta Cloud text transport failed");
      return { messageId: "", status: "unknown" };
    }
  }

  async sendMedia(msg: WhatsAppOutboundMessage & { mediaUrl: string; mimetype: string }): Promise<WhatsAppSendResult> {
    const type = msg.mimetype.startsWith("image/") ? "image" : msg.mimetype.startsWith("video/") ? "video" : "document";
    return this.sendText({ ...msg, uiMessage: { type, media: { link: msg.mediaUrl, caption: msg.text || undefined } } });
  }

  private async messagePayload(msg: WhatsAppOutboundMessage, credentials: { phoneNumberId: string; accessToken: string }, scope: WhatsAppRequestScope): Promise<Record<string, unknown>> {
    const ui = msg.uiMessage;
    if (!ui) return { type: "text", text: { body: msg.text } };
    if (ui.type === "text") return { type: "text", text: ui.text };
    if (ui.type === "interactive") return { type: "interactive", interactive: ui.interactive };
    const link = new URL(ui.media.link);
    if (link.protocol !== "https:" || link.username || link.password) throw new Error("whatsapp_media_url_invalid");
    if (ui.type === "sticker") return { type: "sticker", sticker: { link: link.href } };
    if (ui.type === "image" && this.images) {
      const id = await this.images.prepare({ link: link.href, graph: this.graph, scope, ...credentials });
      if (id) return { type: "image", image: { id, ...(ui.media.caption ? { caption: ui.media.caption } : {}) } };
    }
    return { type: ui.type, [ui.type]: ui.media };
  }

  private async findConfig(deviceId: string) {
    if (deviceId.startsWith("META_CLOUD:")) return this.configRepo.findById(deviceId.slice("META_CLOUD:".length));
    return this.configRepo.findByDeviceId(deviceId);
  }
}
