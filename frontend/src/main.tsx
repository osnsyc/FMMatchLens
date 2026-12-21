import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import App from "./App.tsx"
import { ThemeProvider } from "@/components/theme-provider.tsx"
import { i18nReady } from "@/i18n"
import { loadCustomRatingWeights } from "@/lib/customRatingWeights"

const container = document.getElementById("root")!
void loadCustomRatingWeights()

void i18nReady.then(
  () => {
    createRoot(container).render(
      <StrictMode>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </StrictMode>
    )
  },
  (error: unknown) => {
    console.error("Unable to initialize interface languages", error)
    const message = document.createElement("p")
    message.setAttribute("role", "alert")
    message.textContent = "Unable to load the interface. Reload the page to try again."
    container.replaceChildren(message)
  }
)
