import { Inject, Injectable, BadRequestException, UnauthorizedException, Logger, Optional } from "@nestjs/common";
import { RECOVERY_TEMPLATE_INITIALIZER, type RecoveryTemplateInitializer } from "../../whatsapp-templates/domain/ports/recovery-template-lifecycle.port.js";
import { AUTH_REPOSITORY, type AuthRepository } from "../domain/ports/auth-repository.port.js";
import { OAUTH_PROVIDER_PORT, type OAuthProvider, type OAuthProviderPort } from "../domain/ports/oauth-provider.port.js";
import type { MerchantIdGenerator } from "../domain/ports/merchant-id-generator.port.js";
import { MERCHANT_ID_GENERATOR } from "../domain/ports/merchant-id-generator.port.js";
import { JwtService } from "../domain/services/jwt.service.js";
import { normalizeEmail } from "../domain/validators.js";
import type { AuthResponse } from "../domain/auth.types.js";
import { toAuthResponse } from "./auth-response.js";
import { CorrelationIdStorage } from "../../../shared/logger/correlation-id.storage.js";
import { generateUniqueSlug } from "../../../shared/utils/slugify.js";
import { AccountWelcomeQueue } from "../../account-welcome/account-welcome.queue.js";
import { MerchantSlugAlreadyTakenError } from "../domain/errors.js";

export interface OAuthCallbackRequest {
  provider: OAuthProvider;
  code: string;
  state: string;
  code_verifier?: string;
}

export interface OAuthAuthResponse extends AuthResponse {
  onboarding_required: boolean;
  profile: { name: string; email: string };
}

@Injectable()
export class OAuthCallbackUseCase {
  private readonly logger = new Logger(OAuthCallbackUseCase.name);

  constructor(
    @Inject(OAUTH_PROVIDER_PORT) private readonly oauthProvider: OAuthProviderPort,
    @Inject(AUTH_REPOSITORY) private readonly repository: AuthRepository,
    @Inject(MERCHANT_ID_GENERATOR) private readonly idGenerator: MerchantIdGenerator,
    private readonly jwt: JwtService,
    @Optional() @Inject(RECOVERY_TEMPLATE_INITIALIZER) private readonly recoveryTemplates?: RecoveryTemplateInitializer,
    @Optional() private readonly welcome?: AccountWelcomeQueue,
  ) {}

  async execute(input: OAuthCallbackRequest): Promise<OAuthAuthResponse> {
    if (!input.provider || typeof input.code !== "string" || !input.code.trim() || typeof input.state !== "string" || !input.state.trim()) {
      throw new BadRequestException("provider, code and state are required");
    }

    if (!["github", "google", "microsoft", "facebook"].includes(input.provider)) {
      throw new BadRequestException("unsupported_oauth_provider");
    }

    // 1. Exchange code for profile
    if (input.code_verifier !== undefined && (typeof input.code_verifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(input.code_verifier))) {
      throw new BadRequestException("invalid_oauth_proof_key");
    }
    const profile = await this.oauthProvider.exchangeCodeForProfile(input.provider, input.code, { codeVerifier: input.code_verifier });
    const email = normalizeEmail(profile.email);

    // Provider subject wins even if the provider's display email later changes.
    const linkedUser = await this.repository.findUserByOAuth(input.provider, profile.providerId);
    const existingUser = linkedUser ?? await this.repository.findUserByEmail(email);

    if (existingUser?.disabledAt) throw new BadRequestException("account_disabled");
    if (existingUser) {
      if (!linkedUser && profile.emailVerified !== true) {
        throw new UnauthorizedException({ code: "oauth_account_link_required", message: "Já existe uma conta com este e-mail. Entre usando a opção utilizada no cadastro ou recupere sua senha." });
      }
      // Link OAuth provider if not already linked
      if (!existingUser.oauthProvider) {
        await this.repository.linkOAuthToUser(existingUser.id, input.provider, profile.providerId);
      }
      const merchant = await this.repository.findMerchantById(existingUser.merchantId);
      return {
        ...(await toAuthResponse(existingUser, this.jwt)),
        onboarding_required: merchant?.oauthRegistrationPending === true,
        profile: { name: merchant?.ownerName || profile.name || "", email: existingUser.email },
      };
    }

    // 3. New user — create merchant with OAuth owner
    const merchantId = this.idGenerator.generate();
    const merchantName = profile.name || email.split("@")[0]!;

    let created: Awaited<ReturnType<AuthRepository["createMerchantWithOAuthOwner"]>> | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const slug = await generateUniqueSlug(
        merchantName,
        async (candidate) => !(await this.repository.isSlugTaken(candidate)),
      );
      try {
        created = await this.repository.createMerchantWithOAuthOwner({
          merchantId,
          merchantName,
          storeSlug: slug,
          ownerName: profile.name || "",
          email,
          oauthProvider: input.provider,
          oauthProviderId: profile.providerId,
        });
        break;
      } catch (err: unknown) {
        if (!(err instanceof MerchantSlugAlreadyTakenError) || attempt === 2) throw err;
      }
    }
    if (!created) throw new BadRequestException("merchant_creation_failed");
    await this.welcome?.enqueue({ audience: "merchant", accountId: created.user.id, merchantId }).catch(() => this.logger.warn("account_welcome_enqueue_failed"));

    await this.recoveryTemplates?.ensure(merchantId).catch(() => {
      this.logger.warn("Recovery template initialization deferred to monitor");
    });

    return {
      ...(await toAuthResponse(created.user, this.jwt)),
      onboarding_required: true,
      profile: { name: profile.name || "", email },
    };
  }
}
