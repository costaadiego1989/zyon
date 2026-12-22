import { createRoot } from "react-dom/client";
import { DashboardShell } from "../src/shell/DashboardShell.js";
import { ApiContext, useApiInstance } from "../src/hooks/useApi.js";
import "../src/styles.css";

function App() {
  const api = useApiInstance(location.origin);
  const role = new URLSearchParams(location.search).has("staff") ? "STAFF" : "OWNER";
  return <ApiContext.Provider value={api}>
    <DashboardShell me={{
      id: "loja", user_id: "local", role, plan: "BOTH", name: "Loja local",
      businessMode: "products", businessModeSelectionState: "selected",
    }} onLogout={() => {}} onboardingCompleted />
  </ApiContext.Provider>;
}
createRoot(document.getElementById("root")!).render(<App/>);
