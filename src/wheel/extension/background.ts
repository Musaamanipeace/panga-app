// Background script / service worker for Panga Wheel Typer (Chrome MV3 & Firefox MV3).
import { getWebExtensionApi, queryActiveTab, sendTabMessage } from "./browserApi";

const api = getWebExtensionApi();

api?.commands?.onCommand?.addListener((command) => {
  if (command !== "toggle-wheel-typer") return;
  void queryActiveTab().then((tab) => {
    if (tab?.id !== undefined) {
      void sendTabMessage(tab.id, { type: "panga-wheel-toggle" });
    }
  });
});
