import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import WheelTyperPanel from "../components/apps/WheelTyperPanel";

/** Wheel Typer on its own, for the small window opened from the Menu or Quick links. */
export default function WheelWindow() {
  const navigate = useNavigate();

  useEffect(() => {
    const previous = document.title;
    document.title = "Wheel Typer · Panga";
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <main className="wt-window">
      <h1 className="wt-window-title">Wheel Typer</h1>
      <WheelTyperPanel
        slot="window"
        onBack={() => {
          if (window.history.length > 1) navigate(-1);
          else navigate("/home?tab=Home");
        }}
      />
    </main>
  );
}
