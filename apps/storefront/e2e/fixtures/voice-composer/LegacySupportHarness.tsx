import { useSupportPanel } from "../../../src/lib/viewmodels/useSupportPanel";

/** Compatibility browser harness. The production SupportPanel uses its native
 * case/inbox flow; this hook is not wired into that production component. */
export function LegacySupportHarness() {
  const vm = useSupportPanel({ open: true, merchantId: "voice-qa" });
  return <main>
    <p>Legacy support compatibility fixture</p>
    <form onSubmit={vm.handleSubmit}>
      <input aria-label="Pergunta de suporte" value={vm.input} onChange={event => vm.setInput(event.target.value)} />
      <button type="submit" disabled={vm.isLoading}>Enviar suporte</button>
    </form>
    {vm.faqItems.map(item => <button key={item.id ?? item.question} onClick={() => vm.handleFaqClick(item.question)}>{item.question}</button>)}
    {vm.messages.map(message => <p key={message.id}>{message.text}</p>)}
  </main>;
}
