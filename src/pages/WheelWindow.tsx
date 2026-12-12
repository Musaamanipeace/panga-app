import { useEffect } from "react";
import WheelTyperPanel from "../components/apps/WheelTyperPanel";

/** Wheel Typer on its own, for the small window opened from the Menu or Quick links. */
export default function WheelWindow() {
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
      <WheelTyperPanel slot="window" />
    </main>
  );
}
