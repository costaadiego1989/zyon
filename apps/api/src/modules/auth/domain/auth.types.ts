/**
 * Closes M12: explicit TenantRole union decoupled from AuthUser.
 * Closes M6, H2: AuthResponse + toAuthResponse moved to domain layer.
 * Closes L16: BearerTokenView extracted.
 */
export type TenantRole = "owner" | "admin" | "staff" | "seller";

export interface AuthMerchant {
  id: string;
  name: string;
  oauthRegistrationPending?: boolean;
  ownerName?: string;
  businessMode?: "products" | "services";
  businessModeSelectedAt?: Date;
}

export interface AuthUser {
  id: string;
  merchantId: string;
  email: string;
  passwordHash?: string;
  role: TenantRole;
  authVersion?: number;
  disabledAt?: Date;
  oauthProvider?: string;
  oauthProviderId?: string;
}

export interface AuthenticatedPrincipal {
  userId: string;
  merchantId: string;
  email: string;
  role: TenantRole;
  authVersion?: number;
}

export interface AuthTokens {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
}

export interface BearerTokenView {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
}

export interface AuthResponse extends BearerTokenView {
  merchant_id: string;
  user_id: string;
  email: string;
}

export interface CookieConfig {
  cookieName: string;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
  domain?: string;
  partitioned?: boolean;
  cookieMaxAgeSeconds?: number;
}
