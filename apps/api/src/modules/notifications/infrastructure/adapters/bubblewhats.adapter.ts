import { Injectable, Logger } from "@nestjs/common";
import type { WhatsAppSenderPort, WhatsAppMessage, WhatsAppSendResult } from "../../domain/ports/whatsapp-sender.port.js";

/** Unprefixed national numbers include DDD, which may itself be 55. */
export function whatsappDestination(phone: string): string {
  const raw = phone.trim();
  const digits = raw.replace(/\D/g, "");
  if (!/^\+?[\d ().-]+$/.test(raw) || !/^[1-9]\d{7,14}$/.test(digits)) return "";
  if (raw.startsWith("+") || digits.length > 11) return digits;
  return digits.length >= 10 ? "55" + digits : "";
}

@Injectable()
export class BubbleWhatsAdapter implements WhatsAppSenderPort {
  private readonly logger = new Logger(BubbleWhatsAdapter.name);

  async send(msg: WhatsAppMessage): Promise<WhatsAppSendResult> {
    const baseUrl = process.env.BUBBLEWHATS_API_URL;
    const token = process.env.BUBBLEWHATS_TOKEN;

    if (!baseUrl || !token) {
      this.logger.warn("BubbleWhats not configured (BUBBLEWHATS_API_URL / BUBBLEWHATS_TOKEN missing)");
      return { status: "skipped", reason: "not_configured" };
    }

    if (!msg.phone) {
      this.logger.warn("Skipping WhatsApp: no phone number");
      return { status: "skipped", reason: "missing_phone" };
    }

    const number = whatsappDestination(msg.phone);
    if (!number) return { status: "skipped", reason: "missing_phone" };
    const jid = `${number}@s.whatsapp.net`;

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/send-message`, {
        method: "POST",
        headers: {
          Authorization: token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jid,
          message: msg.message,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      // Network/transport failure — throw so the queue worker retries with backoff.
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error("BubbleWhats transport error");
      throw new Error(`whatsapp_send_transport_failed: ${reason}`);
    }

    if (response.ok) {
      this.logger.log("WhatsApp accepted by gateway");
      return { status: "accepted" };
    }

    // Delivery rejected by gateway — throw so retry/backoff fires instead of
    // silently marking the message as sent.
    const errText = await response.text().catch(() => "");
    this.logger.error("BubbleWhats failed", { status: response.status });
    throw new Error(`whatsapp_send_failed: ${response.status} ${errText}`.trim());
  }
}
