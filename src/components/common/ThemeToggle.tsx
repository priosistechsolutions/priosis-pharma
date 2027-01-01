import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

const THEME_KEY = "priosis_theme_preference";

function readInitialDark(): boolean {
  try {
    if (typeof window === "undefined") return false;
    const saved = window.localStorage?.getItem?.(THEME_KEY);
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return false;
  } catch {
    return false;
  }
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [dark, setDark] = useState<boolean>(readInitialDark);

  useEffect(() => {
    try {
      document.documentElement.classList.toggle("dark", dark);
      window.localStorage?.setItem?.(THEME_KEY, dark ? "dark" : "light");
    } catch {
      // ignore storage errors in restricted environments
    }
  }, [dark]);

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => setDark((prev) => !prev)}
      className={className}
    >
      {dark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
    </Button>
  );
}
