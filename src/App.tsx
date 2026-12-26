import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useSearchParams } from "react-router-dom";
import VoiceProvider from "./voice/VoiceProvider";
import { warmupVoiceModel } from "./voice/warmup";
import { ensureSeedData } from "./data/db";
import { startReminderScheduler } from "./data/reminders";
import { canUseApp, restoreSession } from "./auth/session";
import { WHEEL_WINDOW_PATH } from "./wheel/openWindow";
import { ToastContainer, ConfirmDialogHost, Loading, useLoadingBorderSignal } from "./components/ui";
import PangaLogo from "./components/PangaLogo";
import { resolveColdStartRestoreRoute } from "./pwa/lastRoute";
import { reconcileBackgroundFetchDownloads } from "./ai/local/modelCache";
import "./index.css";

const Landing = lazy(() => import("./pages/Landing"));
const AppShell = lazy(() => import("./components/AppShell"));
const PangaHome = lazy(() => import("./pages/PangaHome"));
const WheelWindow = lazy(() => import("./pages/WheelWindow"));
const Settings = lazy(() => import("./pages/Settings"));
const Downloads = lazy(() => import("./pages/Downloads"));
const Profile = lazy(() => import("./pages/Profile"));
const OrbCustomize = lazy(() => import("./pages/OrbCustomize"));

function RequireAuth({ children }: { children: React.ReactNode }) {
  if (!canUseApp()) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function ColdStartRestoreGuard({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const [initialUrl] = useState(() => `${location.pathname}${location.search}${location.hash}`);
  const [redirectTarget, setRedirectTarget] = useState<string | null>(() =>
    resolveColdStartRestoreRoute(location.pathname, location.search)
  );
  const currentUrl = `${location.pathname}${location.search}${location.hash}`;

  useEffect(() => {
    if (redirectTarget && currentUrl !== initialUrl) {
      setRedirectTarget(null);
    }
  }, [redirectTarget, currentUrl, initialUrl]);

  if (redirectTarget && currentUrl === initialUrl) {
    return <Navigate to={redirectTarget} replace />;
  }
  return <>{children}</>;
}

function LegacyAppsRedirect() {
  const [params] = useSearchParams();
  const app = params.get("app")?.trim().toLowerCase();
  const id = params.get("id");
  if (app === "vocabulary" || app === "vocab") {
    return (
      <Navigate
        to={id ? `/home?tab=Vocabulary&id=${encodeURIComponent(id)}` : "/home?tab=Vocabulary"}
        replace
      />
    );
  }
  if (app === "wheel") {
    return <Navigate to="/home?tab=Wheel%20Typer" replace />;
  }
  return <Navigate to="/home?tab=Home" replace />;
}

function App() {
  const [ready, setReady] = useState(false);
  useLoadingBorderSignal(!ready);
  // The Wheel Typer window is a second copy of the app: it must not schedule
  // reminders twice, load the speech model or show the floating mic.
  const [isWheelWindow] = useState(
    () => window.location.pathname.replace(/\/$/, "") === WHEEL_WINDOW_PATH,
  );

  useEffect(() => {
    void restoreSession().then(async () => {
      await ensureSeedData();
      if (canUseApp() && !isWheelWindow) {
        void startReminderScheduler();
      }
      setReady(true);
      if (!isWheelWindow) {
        void reconcileBackgroundFetchDownloads().catch(() => {});
        warmupVoiceModel();
      }
    });
  }, [isWheelWindow]);

  useEffect(() => {
    if (isWheelWindow || typeof document === "undefined") return;
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void reconcileBackgroundFetchDownloads().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [isWheelWindow]);

  if (!ready) {
    return (
      <div className="page landing">
        <div className="landing-mark" data-tip="Panga">
          <PangaLogo size={34} className="landing-mark-icon" />
          <h1>Panga</h1>
        </div>
        <p className="landing-tagline">Catch your thoughts. Tick off tasks.</p>
        <p style={{ color: "var(--color-text-muted)" }}>Loading…</p>
      </div>
    );
  }

  const routes = (
    <BrowserRouter>
      <Suspense fallback={<div className="page"><Loading label="Loading…" /></div>}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route
            path={WHEEL_WINDOW_PATH}
            element={
              <RequireAuth>
                <WheelWindow />
              </RequireAuth>
            }
          />
          <Route
            element={
              <RequireAuth>
                <ColdStartRestoreGuard>
                  <AppShell />
                </ColdStartRestoreGuard>
              </RequireAuth>
            }
          >
            <Route path="/home" element={<PangaHome />} />
            <Route path="/apps" element={<LegacyAppsRedirect />} />
            <Route path="/downloads" element={<Downloads />} />
            <Route path="/customize" element={<OrbCustomize />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/profile" element={<Profile />} />
          </Route>
          <Route path="*" element={<Navigate to={canUseApp() ? "/home?tab=Home" : "/"} replace />} />
        </Routes>
      </Suspense>
      <ToastContainer />
      <ConfirmDialogHost />
    </BrowserRouter>
  );

  return isWheelWindow ? routes : <VoiceProvider>{routes}</VoiceProvider>;
}

export default App;
