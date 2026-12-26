import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import { useHms } from "@/lib/hms/store";
import { DEFAULT_LETTERHEAD, letterheadStyle } from "@/lib/hms/letterhead";
import { fmtDate } from "@/lib/hms/format";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

export function PrintOverlay({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { settings } = useHms();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  // Rendered directly under <body>, so printing can hide the rest of the app completely.
  // Otherwise the hidden app still takes up page height and prints blank pages.
  return createPortal(
    <div id="print-frame" className="fixed inset-0 z-50 overflow-y-auto bg-black/40 p-4">
      <div
        id="print-overlay"
        className="mx-auto max-w-4xl rounded-lg bg-white p-8 text-slate-900 shadow-xl"
      >
        <div className="no-print mb-4 flex justify-end gap-2">
          <Button onClick={() => window.print()}>
            <Printer className="h-4 w-4" /> Print
          </Button>
          <Button variant="outline" onClick={onClose}>
            <X className="h-4 w-4" /> Close
          </Button>
        </div>

        {/* Always takes the letterhead's height. When the switch is off the picture and the
            rule under it are made transparent (not hidden): the print stylesheet forces
            visibility on everything in the overlay, so only opacity reliably blanks them on paper.
            The body then starts at the same place as on the pre-printed letterhead paper. */}
        <header
          aria-hidden={!settings.printLetterhead}
          className={cn(
            "mb-5 border-b-2 pb-3",
            settings.printLetterhead ? "border-slate-800" : "border-transparent",
          )}
        >
          <img
            src={settings.letterheadImage || DEFAULT_LETTERHEAD}
            alt="Printout header"
            className={cn(
              "mx-auto block max-w-full object-contain",
              !settings.printLetterhead && "opacity-0",
            )}
            style={letterheadStyle(settings)}
          />
        </header>

        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <span className="text-sm">Date: {fmtDate(Date.now())}</span>
        </div>

        <div className="print-body text-sm [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-300 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-100 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
