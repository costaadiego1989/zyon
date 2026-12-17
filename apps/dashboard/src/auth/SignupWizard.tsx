import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, User, Building2, KeyRound } from "lucide-react";
import { SocialLoginButtons } from "./SocialLoginButtons.js";
import { friendlyAuthError } from "./auth-error.js";
import { Turnstile } from "./Turnstile.js";
import { maskPhone, maskCpfCnpj, validateCpfCnpj } from "../utils/masks.js";
import { STORE_CATEGORIES, ROLES, VOLUMES } from "../lib/signup-options.js";
import { SegmentSelect } from "../components/SegmentSelect.js";
import { isAuthCaptchaReady, requiresAuthCaptcha, type SocialLoginProvider } from "./auth-config.js";
import type { DashboardRegisterPayload } from "../api/types.js";

export type SignupBusinessMode = "products" | "services";
const BUSINESS_MODE_DRAFT = "zyon.signup.business-mode";
export function readSignupBusinessMode(value: string | null): SignupBusinessMode | "" {
  return value === "products" || value === "services" ? value : "";
}

export interface SignupWizardProps {
  busy: boolean;
  hint: string | null;
  onRegister: (payload: DashboardRegisterPayload) => Promise<void>;
  onSaveTheme: (theme: { accentColor: string; logoUrl: string; headerTitle: string; agentName: string }) => Promise<void>;
  onSaveCompanyData?: (data: { business_mode: SignupBusinessMode; slug?: string; company: Record<string, unknown>; social?: Record<string, unknown>; oauth_registration_pending?: boolean; owner_name?: string }) => Promise<void>;
  onSaveOwner?: (data: { name: string; phone: string }) => Promise<void>;
  onComplete: () => Promise<void>;
  onSwitchToLogin: () => void;
  onSocialLogin?: (provider: SocialLoginProvider) => void;
  // Cloudflare Turnstile: site key ("" disables) + controlled token from parent.
  turnstileSiteKey: string;
  captchaToken: string | null;
  setCaptchaToken: (token: string | null) => void;
  oauthProfile?: { name: string; email: string } | null;
}

interface PersonDraft {
  name: string;
  role: string;
}

interface BusinessDraft {
  name: string;
  segment: string;
  volume: string;
  taxId: string;
  businessMode: SignupBusinessMode | "";
}

interface AccountDraft {
  email: string;
  password: string;
  confirmPassword: string;
  phone: string;
}

const STEP_META = [
  { icon: User, label: "Quem é você" },
  { icon: Building2, label: "Sobre a empresa" },
  { icon: KeyRound, label: "Criar conta" },
];

export function SignupWizard(props: SignupWizardProps) {
  const captchaRequired = requiresAuthCaptcha(props.turnstileSiteKey, import.meta.env.PROD);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const isOAuth = Boolean(props.oauthProfile);
  const accountCreated = useRef(isOAuth);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [localBusy, setLocalBusy] = useState(false);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<InvalidField>();
  function fail(field: string, message: string) {
    setInvalid({ field, message });
  }
  useEffect(() => {
    if (invalid) document.getElementById(invalid.field)?.focus();
  }, [invalid]);
  const [person, setPerson] = useState<PersonDraft>({ name: props.oauthProfile?.name ?? "", role: "" });
  const [business, setBusiness] = useState<BusinessDraft>(() => {
    let businessMode: SignupBusinessMode | "" = "";
    try { businessMode = readSignupBusinessMode(window.sessionStorage.getItem(BUSINESS_MODE_DRAFT)); } catch { /* Storage is optional; explicit selection still works. */ }
    return { name: "", segment: "", volume: "", taxId: "", businessMode };
  });
  const [account, setAccount] = useState<AccountDraft>({ email: props.oauthProfile?.email ?? "", password: "", confirmPassword: "", phone: "" });

  const busy = props.busy || localBusy;
  const hint = invalid ? null : error ?? props.hint;
  useEffect(() => { if (step > 1) titleRef.current?.focus({ preventScroll: true }); }, [step]);
  useEffect(() => {
    try {
      if (business.businessMode) window.sessionStorage.setItem(BUSINESS_MODE_DRAFT, business.businessMode);
    } catch { /* A blocked browser store must not prevent signup. */ }
  }, [business.businessMode]);

  function goNext() {
    setError(null);
    setInvalid(undefined);
    if (step === 1) {
      if (!person.name.trim()) { fail("signup-name", "Informe seu nome completo."); return; }
      if (!person.role) { fail("signup-role", "Selecione seu cargo."); return; }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!business.businessMode) { fail("signup-mode", "Escolha se sua empresa vende produtos ou serviços."); return; }
      if (!business.name.trim()) { fail("signup-store", "Informe o nome da loja."); return; }
      if (!business.taxId.trim()) { fail("signup-tax", "Informe o CPF ou CNPJ."); return; }
      if (!validateCpfCnpj(business.taxId)) { fail("signup-tax", "CPF ou CNPJ inválido. Verifique os dígitos."); return; }
      setStep(3);
      return;
    }
  }

  function goBack() {
    setError(null);
    setInvalid(undefined);
    if (step === 2) setStep(1);
    else if (step === 3) setStep(2);
  }

  async function handleSubmit() {
    if (busy) return;
    setError(null);
    setInvalid(undefined);
    if (!business.businessMode) { fail("signup-mode", "Escolha se sua empresa vende produtos ou serviços."); setStep(2); return; }
    if (!account.email.trim() || (!isOAuth && !account.password)) { fail(!account.email.trim() ? "signup-email" : "signup-password", !account.email.trim() ? "Informe o e-mail." : "Informe a senha."); return; }
    if (!isOAuth && account.password.length < 8) { fail("signup-password", "Mínimo 8 caracteres, com letra e número."); return; }
    if (!isOAuth && account.password !== account.confirmPassword) { fail("signup-confirm-password", "As senhas não coincidem."); return; }
    if (!account.phone.trim() || account.phone.replace(/\D/g, "").length < 10) { fail("signup-phone", "Informe um celular válido."); return; }
    if (!isOAuth && !accountCreated.current && !isAuthCaptchaReady(props.turnstileSiteKey, props.captchaToken, import.meta.env.PROD)) {
      setError("Confirme que você não é um robô.");
      return;
    }

    setLocalBusy(true);
    try {
      if (!accountCreated.current) {
        await props.onRegister({
          merchant_name: business.name.trim(),
          email: account.email.trim(),
          password: account.password,
          business_mode: business.businessMode,
          turnstile_token: props.captchaToken ?? undefined,
        });
        accountCreated.current = true;
      }
      await props.onSaveOwner?.({ name: person.name.trim(), phone: account.phone.replace(/\D/g, "") });
      await props.onSaveTheme({
        accentColor: "#0F766E",
        logoUrl: "",
        headerTitle: business.name.trim(),
        agentName: "Assistente Zyon",
      });
      if (props.onSaveCompanyData) {
        await props.onSaveCompanyData({
          business_mode: business.businessMode,
          oauth_registration_pending: isOAuth,
          owner_name: person.name.trim(),
          company: {
            razaoSocial: business.name.trim(),
            cnpj: business.taxId.replace(/\D/g, ""),
            email: account.email.trim(),
            phone: account.phone.replace(/\D/g, ""),
          },
        });
      }
      await props.onComplete();
      try { window.sessionStorage.removeItem(BUSINESS_MODE_DRAFT); } catch { /* Storage is optional. */ }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setLocalBusy(false);
      props.setCaptchaToken(null);
      setCaptchaAttempt(value => value + 1);
    }
  }

  return (
    <form className="auth-form" noValidate aria-busy={busy} onSubmit={(event) => { event.preventDefault(); if (!busy) { if (step < 3) goNext(); else void handleSubmit(); } }}>
      <ProgressBar step={step} busy={busy} onBack={target => {
        setInvalid(undefined);
        setError(null);
        setStep(target);
      }} />

      <div className="auth-form__header">
        <h2 ref={titleRef} tabIndex={-1} className="auth-form__title">{STEP_META[step - 1].label}</h2>
        <p className="auth-form__subtitle">
          {step === 1 && "Vamos preparar sua loja autônoma. Preencha os dois campos obrigatórios."}
          {step === 2 && "Informe o tipo de negócio, o nome e o documento da loja."}
          {step === 3 && "Preencha todos os campos para acessar o painel."}
        </p>
      </div>

      {step === 1 && !isOAuth && props.onSocialLogin && (
        <>
          <SocialLoginButtons busy={busy} onProviderClick={props.onSocialLogin} />
          <div className="auth-divider"><span>ou preencha manualmente</span></div>
        </>
      )}

      <div className="auth-form-fields" key={step} onChange={() => setInvalid(undefined)}>
      <FieldErrorContext.Provider value={invalid}>
      {step === 1 && <PersonFields draft={person} onChange={setPerson} />}
      {step === 2 && <BusinessFields draft={business} onChange={setBusiness} />}
      {step === 3 && <AccountFields draft={account} onChange={setAccount} oauth={isOAuth} />}
      </FieldErrorContext.Provider>
      </div>

      {step === 3 && !isOAuth && !accountCreated.current && captchaRequired ? (
        <div style={{ marginTop: 8 }}>
          <Turnstile required={captchaRequired} action="signup" resetKey={captchaAttempt} theme="light" siteKey={props.turnstileSiteKey} onChange={props.setCaptchaToken} />
        </div>
      ) : null}

      {hint ? <div className="auth-hint" role="alert">{hint}</div> : null}

      {step < 3 ? (
        <button type="submit" disabled={busy} className="auth-cta">
          Continuar <ArrowRight size={16} />
        </button>
      ) : (
        <button
          type="submit"
          disabled={
            busy ||
            (!isOAuth && !accountCreated.current && !isAuthCaptchaReady(props.turnstileSiteKey, props.captchaToken, import.meta.env.PROD))
          }
          className="auth-cta"
        >
          {busy ? "Salvando..." : isOAuth ? "Concluir cadastro" : "Criar conta"}
        </button>
      )}

      {step === 3 && (
        <p className="auth-terms">
          Ao criar a conta você concorda com os <a href="https://www.zyon-payments.com.br/termos" target="_blank" rel="noreferrer">Termos de Uso</a> e a <a href="https://www.zyon-payments.com.br/privacidade" target="_blank" rel="noreferrer">Política de Privacidade</a> do Zyon.
        </p>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
        {step > 1 ? (
          <button type="button" onClick={goBack} disabled={busy} className="auth-btn-secondary">
            <ArrowLeft size={14} /> Voltar
          </button>
        ) : <span />}
        <p className="auth-switch" style={{ margin: 0 }}>
          Já tem conta? <button type="button" onClick={props.onSwitchToLogin} className="auth-switch__link">Entrar</button>
        </p>
      </div>
    </form>
  );
}

function ProgressBar({ step, busy, onBack }: { step: 1 | 2 | 3; busy: boolean; onBack: (step: 1 | 2) => void }) {
  return (
    <div className="auth-progress" role="list" aria-label="Etapas do cadastro">
      {STEP_META.map((meta, idx) => {
        const n = idx + 1;
        const isCompleted = step > n;
        const isActive = step === n;
        const Icon = meta.icon;
        const barCls = isCompleted ? "auth-progress__bar--filled" : isActive ? "auth-progress__bar--active" : "auth-progress__bar--empty";
        const labelCls = isCompleted ? "auth-progress__label--completed" : isActive ? "auth-progress__label--active" : "";
        return (
          <div key={n} className="auth-progress__item" role="listitem" aria-current={isActive ? "step" : undefined}>
            <div className={`auth-progress__bar ${barCls}`} />
            {isCompleted ? (
              <button type="button" className={`auth-progress__label ${labelCls}`}
                disabled={busy} aria-label={`Voltar para ${meta.label}`} onClick={() => onBack(n === 1 ? 1 : 2)}>
                <CheckCircle2 size={13} /> {meta.label}
              </button>
            ) : <span className={`auth-progress__label ${labelCls}`}><Icon size={13} /> {meta.label}</span>}
          </div>
        );
      })}
    </div>
  );
}

type InvalidField = { field: string; message: string };
const FieldErrorContext = React.createContext<InvalidField | undefined>(undefined);

function fieldProps(id: string, invalid?: InvalidField) {
  return {
    id, required: true,
    "aria-invalid": invalid?.field === id || undefined,
    "aria-describedby": invalid?.field === id ? id + "-error" : undefined,
  };
}

function FieldError({ id }: { id: string }) {
  const invalid = React.useContext(FieldErrorContext);
  return invalid?.field === id ? <span role="alert" id={id + "-error"} className="auth-hint">{invalid.message}</span> : null;
}

function PersonFields({ draft, onChange }: { draft: PersonDraft; onChange: (d: PersonDraft) => void }) {
  const invalid = React.useContext(FieldErrorContext);
  return (
    <>
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-name">Nome completo</label>
        <input {...fieldProps("signup-name", invalid)} autoComplete="name" value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} placeholder="Ana Souza" className="auth-field__input" />
        <FieldError id="signup-name" />
      </div>
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-role">Cargo / papel na empresa</label>
        <select {...fieldProps("signup-role", invalid)} value={draft.role} onChange={(e) => onChange({ ...draft, role: e.target.value })} className="auth-field__select">
          <option value="">Selecione seu cargo</option>
          {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <FieldError id="signup-role" />
      </div>
    </>
  );
}

function BusinessFields({ draft, onChange }: { draft: BusinessDraft; onChange: (d: BusinessDraft) => void }) {
  const invalid = React.useContext(FieldErrorContext);
  return (
    <>
      <BusinessModeChoice value={draft.businessMode} onChange={businessMode => onChange({ ...draft, businessMode })} />
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-store">Nome da loja</label>
        <input {...fieldProps("signup-store", invalid)} autoComplete="organization" value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} placeholder="Loja Aurora" className="auth-field__input" />
        <FieldError id="signup-store" />
      </div>
      <div className="auth-business-row">
        <div className="auth-field">
          <label className="auth-field__label">Segmento (opcional)</label>
          <SegmentSelect
            value={draft.segment}
            onChange={(v) => onChange({ ...draft, segment: v })}
            options={STORE_CATEGORIES}
            placeholder="Buscar segmento…"
          />
        </div>
        <div className="auth-field">
          <label className="auth-field__label" htmlFor="signup-volume">Volume mensal (opcional)</label>
          <select id="signup-volume" value={draft.volume} onChange={(e) => onChange({ ...draft, volume: e.target.value })} className="auth-field__select">
            <option value="">Selecione</option>
            {VOLUMES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
          </select>
        </div>
      </div>
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-tax">CPF ou CNPJ</label>
        <input
          {...fieldProps("signup-tax", invalid)} inputMode="numeric" value={draft.taxId}
          onChange={(e) => onChange({ ...draft, taxId: maskCpfCnpj(e.target.value) })}
          placeholder="CPF ou CNPJ"
          maxLength={18}
          className="auth-field__input"
        />
        <FieldError id="signup-tax" />
      </div>
    </>
  );
}

export function BusinessModeChoice({ value, onChange }: { value: SignupBusinessMode | ""; onChange: (mode: SignupBusinessMode) => void }) {
  const invalid = React.useContext(FieldErrorContext);
  return <fieldset className="auth-business-mode" aria-describedby="signup-business-mode-hint">
    <legend className="auth-field__label">O que sua empresa vende?</legend>
    <p id="signup-business-mode-hint">Escolha uma modalidade. O segmento e o plano são definidos separadamente.</p>
    <div className="auth-business-mode__options">
      {(["products", "services"] as const).map(mode => <label key={mode}>
        <input type="radio" id={mode === "products" ? "signup-mode" : undefined}
          aria-describedby={invalid?.field === "signup-mode" ? "signup-mode-error" : undefined}
          aria-invalid={invalid?.field === "signup-mode" || undefined} name="signup-business-mode" value={mode} checked={value === mode} onChange={() => onChange(mode)} required />
        <span><strong>{mode === "products" ? "Produtos" : "Serviços"}</strong><small>{mode === "products" ? "Catálogo, carrinho e vendas" : "Profissionais e agendamentos"}</small></span>
      </label>)}
    </div>
    <FieldError id="signup-mode" />
  </fieldset>;
}

function AccountFields({ draft, onChange, oauth = false }: { draft: AccountDraft; onChange: (d: AccountDraft) => void; oauth?: boolean }) {
  const invalid = React.useContext(FieldErrorContext);
  return (
    <>
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-email">E-mail corporativo</label>
        <input {...fieldProps("signup-email", invalid)} type="email" value={draft.email} onChange={(e) => onChange({ ...draft, email: e.target.value })} autoComplete="username" placeholder="voce@sualoja.com.br" className="auth-field__input" readOnly={oauth} />
        <FieldError id="signup-email" />
      </div>
      {!oauth && <><div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-password">Senha</label>
        <input {...fieldProps("signup-password", invalid)} type="password" value={draft.password} onChange={(e) => onChange({ ...draft, password: e.target.value })} autoComplete="new-password" placeholder="Mínimo 8 caracteres, com letra e número" minLength={8} className="auth-field__input" />
        <FieldError id="signup-password" />
      </div>
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-confirm-password">Confirmar senha</label>
        <input {...fieldProps("signup-confirm-password", invalid)} type="password" value={draft.confirmPassword} onChange={(e) => onChange({ ...draft, confirmPassword: e.target.value })} autoComplete="new-password" placeholder="Repita a senha" minLength={8} className="auth-field__input" />
        <FieldError id="signup-confirm-password" />
      </div></>}
      <div className="auth-field">
        <label className="auth-field__label" htmlFor="signup-phone">Celular</label>
        <input {...fieldProps("signup-phone", invalid)} autoComplete="tel-national" type="tel" value={draft.phone} onChange={(e) => onChange({ ...draft, phone: maskPhone(e.target.value) })} placeholder="(11) 99999-9999" maxLength={15} className="auth-field__input" />
        <FieldError id="signup-phone" />
      </div>
    </>
  );
}
