import type { AttributionSessionBindingPort } from "../../../meta-ads-agent/domain/types.js";

export interface JourneySession {
  merchantId: string;
  sessionKind: "conversation" | "cart" | "checkout";
  sessionId: string;
  revision: number;
}

/** Only pass references read from authenticated, server-owned commerce records. */
export interface JourneyBinding extends JourneySession {
  serverParent?: JourneySession;
}

export function sessionKey(session: JourneySession): string {
  return JSON.stringify([session.merchantId, session.sessionKind, session.sessionId, session.revision]);
}

export async function checkoutBinding(adapter: AttributionSessionBindingPort, session: JourneySession): Promise<JourneyBinding> {
  if (session.sessionKind !== "checkout") throw new Error("journey_session");
  const { merchantId, sessionId, revision } = session;
  const checkout = { merchantId, sessionId, revision, sessionKind: session.sessionKind };
  const parent = await adapter.parent(merchantId, sessionId);
  if (!parent) return checkout;
  return { ...checkout, serverParent: { merchantId, sessionKind: "cart", sessionId: parent, revision: 0 } };
}

export function resolve(merchantId: string, bindings: readonly JourneyBinding[]): JourneySession[][] {
  if (!merchantId?.trim()) throw new Error("journey_scope");
  const sessions = new Map<string, JourneySession>();
  const parents = new Map<string, string>();

  function add(session: JourneySession): string {
    const { sessionId, sessionKind, revision } = session;
    if (session.merchantId !== merchantId) throw new Error("journey_scope");
    if (!["conversation", "cart", "checkout"].includes(sessionKind)
      || typeof sessionId !== "string" || !/^[a-zA-Z0-9_.:-]{1,255}$/.test(sessionId)
      || !Number.isInteger(revision) || revision < 0 || revision > 2147483647) throw new Error("journey_session");
    const key = sessionKey(session);
    sessions.set(key, { merchantId, sessionKind, sessionId, revision });
    return key;
  }

  for (const binding of bindings) {
    const key = add(binding);
    if (!binding.serverParent) continue;
    const parent = add(binding.serverParent);
    if (parents.has(key) && parents.get(key) !== parent) throw new Error("journey_conflict");
    parents.set(key, parent);
  }

  const groups = new Map<string, JourneySession[]>();
  for (const [key, session] of sessions) {
    const visited = new Set<string>();
    let root = key;
    while (parents.has(root)) {
      if (visited.has(root)) throw new Error("journey_cycle");
      visited.add(root);
      root = parents.get(root)!;
    }
    for (const item of visited) parents.set(item, root);
    const group = groups.get(root) ?? [];
    group.push(session);
    groups.set(root, group);
  }
  return [...groups.values()];
}
