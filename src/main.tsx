import React from "react"; import ReactDOM from "react-dom/client"; import {BrowserRouter} from "react-router-dom"; import {QueryClient,QueryClientProvider} from "@tanstack/react-query"; import App from "@/app/App"; import "@/styles.css";

window.addEventListener("vite:preloadError", () => {
  const key = "ph_chunk_reload_at";
  const last = Number(sessionStorage.getItem(key) || "0");
  if (Date.now() - last > 10000) {
    sessionStorage.setItem(key, String(Date.now()));
    window.location.reload();
  }
});

// Prevent mouse-wheel scroll from accidentally changing <input type="number"> values
document.addEventListener(
  "wheel",
  () => {
    const el = document.activeElement as HTMLInputElement | null;
    if (el && el.tagName === "INPUT" && el.type === "number") {
      el.blur();
    }
  },
  { passive: true }
);

const client=new QueryClient();
ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><QueryClientProvider client={client}><BrowserRouter><App/></BrowserRouter></QueryClientProvider></React.StrictMode>);
