import type { MerchantThemeAppearance, StorefrontPublicUiAction as StorefrontReadUiAction } from "@zyon/shared-types";
import type { CrossSellDisplayProduct } from "@/lib/storefront-cross-sell-flow";
import type { CartLineSelection } from "@/lib/cart-line-selection";
export type Message = {
  id: string;
  role: "user" | "agent";
  text?: string;
  attachment?: ConversationAttachmentPreview;
  blocks?: any[];
  ephemeral?: boolean;
  idleRevision?: number;
};

/** Read-only transcript. Historical commerce blocks and attachment payloads are never restored. */
export interface ConversationHistoryMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  sequence: number;
  client_id?:string;
}

export interface ConversationHistoryResponse {
  conversation_id: string;
  messages: ConversationHistoryMessage[];
  handoff?:boolean;
  format?:"messages-v1";
}

export type ConversationAttachment =
  | { kind: "image"; name: string; mimeType: "image/jpeg" | "image/png" | "image/webp"; dataBase64: string }
  | { kind: "shopping_list"; name: string; mimeType: "text/plain" | "text/csv"; text: string };

export type ConversationAttachmentPreview = Pick<ConversationAttachment, "kind" | "name">;

export type Channel = "chat" | "voice";
export type Theme = "dark" | "light";
export type Mode = "intro" | "chat";

export interface ConversationViewModelProps {
  storeName: string;
  businessMode?: "products" | "services";
  merchantId?: string;
  merchantSlug?: string;
  agentName?: string;
  agentGreeting?: string;
  quickReplies?: string[];
  returnOrderId?: string;
  merchantTheme?: MerchantThemeAppearance;
  budgetModeEnabled?: boolean;
  themeMode?: "dark" | "light" | "grey";
  agentMode?: "silent_until_trigger" | "proactive" | "manual_only";
  agentInitialDelaySeconds?: number;
  marketingCrmEnabled?:boolean;
  contactConsentOwner?: "storefront" | "conversation";
}

export interface ConversationViewModelState {
  mode: Mode;
  channel: Channel | null;
  theme: Theme;
  messages: Message[];
  input: string;
  isLoading: boolean;
  humanHandoff: boolean;
  marketingChoiceRequired:boolean;
  conversationId: string | null;
  supportOpen: boolean;
  buyerHubOpen: boolean;
  cartDrawerForceOpen: boolean;
  showBuyerAuth: boolean;
  checkoutIntent: string | null;
  policyModal: { title: string; content: string } | null;
  crossSellPending: CrossSellInterstitialData | null;
  productCrossSell: ProductCrossSellPlacement | null;
  preparedCheckout: {
    actionId: string;
    cartId: string;
    shippingPreference: "fastest" | "cheapest";
    paymentPreference: "pix" | "card";
  } | null;
}

export interface CrossSellInterstitialData {
  trigger: string;
  products: CrossSellDisplayProduct[];
}

/** A pre-cart offer belongs to the product the buyer is currently viewing. */
export interface ProductCrossSellPlacement {
  productId: string;
  data: CrossSellInterstitialData;
}

export interface ConversationViewModelActions {
  chooseMarketing:(choice:"granted"|"declined")=>void;
  returnToCurrentConversation: () => void;
  selectChannel: (ch: Channel) => void;
  toggleChannel: () => void;
  toggleTheme: () => void;
  /** Resolves a signed conversation before a client-only capability is requested. */
  ensureConversation: () => Promise<string | null>;
  sendMessage: (text: string, attachment?: ConversationAttachment, uiAction?: StorefrontReadUiAction, voiceTurnToken?: string) => Promise<CommerceTurnResult | null>;
  handleQuickReply: (option: string, uiAction?: StorefrontReadUiAction) => void;
  appendAgentMessage: (message: Pick<Message, "text" | "blocks">) => void;
  handleUpdateQuantity: (variantId: string, quantity: number, selection?: CartLineSelection) => void;
  setInput: (value: string) => void;
  setSupportOpen: (value: boolean | ((prev: boolean) => boolean)) => void;
  setBuyerHubOpen: (value: boolean | ((prev: boolean) => boolean)) => void;
  setShowBuyerAuth: (value: boolean) => void;
  setCheckoutIntent: (value: string | null) => void;
  setPolicyModal: (value: { title: string; content: string } | null) => void;
  setCartDrawerForceOpen: (value: boolean) => void;
  dismissCrossSell: () => void;
  setCrossSellPending: (value: CrossSellInterstitialData | null) => void;
  dismissProductCrossSell: () => void;
  clearPreparedCheckout: () => void;
}

/** Result emitted by the authoritative commerce agent after a buyer turn. */
export interface CommerceTurnResult {
  agentMessage: string;
  blocks: any[];
}
