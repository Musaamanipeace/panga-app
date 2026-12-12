import { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Landing from "./pages/Landing";
import PangaHome from "./pages/PangaHome";
import PangaApps from "./pages/PangaApps";
import WheelWindow from "./pages/WheelWindow";
import { WHEEL_WINDOW_PATH } from "./wheel/openWindow";
import Settings from "./pages/Settings";
import OrbCustomize from "./pages/OrbCustomize";
import AppShell from "./components/AppShell";
import VoiceProvider from "./voice/VoiceProvider";
import { warmupVoiceModel } from "./voice/warmup";
import { ensureSeedData } from "./data/db";
import { startReminderScheduler } from "./data/reminders";
import { canUseApp, restoreSession } from "./auth/session";
import { ToastContainer, ConfirmDialogHost } from "./components/ui";
import { IconMachete } from "./components/skeleton/SkeletonIcons";
import "./index.css";

function RequireAuth({ children }: { children: React.ReactNode }) {
  if (!canUseApp()) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function App() {
  const [ready, setReady] = useState(false);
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
      if (!isWheelWindow) warmupVoiceModel();
    });
  }, [isWheelWindow]);

  if (!ready) {
    return (
      <div className="page landing">
        <div className="landing-mark" data-tip="Panga">
          <IconMachete className="landing-mark-icon" width={30} height={30} />
          <h1>Panga</h1>
        </div>
        <p className="landing-tagline">Catch your thoughts. Tick off tasks.</p>
        <p style={{ color: "var(--color-text-muted)" }}>Loading…</p>
      </div>
    );
  }

  const routes = (
    <BrowserRouter>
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
              <AppShell />
            </RequireAuth>
          }
        >
          <Route path="/home" element={<PangaHome />} />
          <Route path="/apps" element={<PangaApps />} />
          <Route path="/customize" element={<OrbCustomize />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to={canUseApp() ? "/home" : "/"} replace />} />
      </Routes>
      <ToastContainer />
      <ConfirmDialogHost />
    </BrowserRouter>
  );

  return isWheelWindow ? routes : <VoiceProvider>{routes}</VoiceProvider>;
}

export default App;
