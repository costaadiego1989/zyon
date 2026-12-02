/** No current merchant evidence is available here. The native handoff
 * service appends ticket confirmation only after persistence succeeds. */
export function smartFallback(_text: string): string {
  return "Não consegui confirmar as informações atuais da loja.";
}
