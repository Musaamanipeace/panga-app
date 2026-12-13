import { notifyLocalDataMutated } from "./db";

export const PANGA_APPS_UPDATED_EVENT = "panga-apps-updated";

export function notifyWorkspaceUpdated(): void {
  notifyLocalDataMutated();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("panga-data-updated"));
    window.dispatchEvent(new CustomEvent("panga-workspaces-updated"));
  }
}
