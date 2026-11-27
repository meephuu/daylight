import { useEffect, useRef, type ReactNode } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface InlineConfirmProps {
  /** The question, e.g. Delete “Push day”? */
  title: ReactNode;
  /** One quiet line of consequence, e.g. Earlier weeks keep it. */
  detail?: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** Deleting shows a bin on the button; replacing does not. */
  deleting?: boolean;
  className?: string;
}

/**
 * A confirmation inside a dialog's own footer, in place of its buttons, instead of a second dialog
 * stacked on top (owner's request, 2026-11-27: stacked pop-ups look bad). A warning icon, the question
 * with one muted line under it, then Cancel (focused, so Enter or Esc never deletes by accident) and the
 * red action. Render it as the dialog's last child, where its footer would be.
 */
export function InlineConfirm({ title, detail, confirmLabel, onConfirm, onCancel, busy = false, deleting = true, className }: InlineConfirmProps) {
  const ref = useRef<HTMLParagraphElement>(null);
  // A long dialog may be scrolled up: bring the question into view.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  return (
    <DialogFooter className={cn("fade-in items-center gap-3 sm:justify-between", className)}>
      <p ref={ref} role="alert" className="flex min-w-0 items-start gap-2 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
        <span>
          <span className="font-medium">{title}</span>
          {detail && <span className="block text-muted-foreground">{detail}</span>}
        </span>
      </p>
      <div className="flex shrink-0 gap-2">
        <Button type="button" variant="outline" autoFocus onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
          {deleting && <Trash2 className="size-4" />}
          {confirmLabel}
        </Button>
      </div>
    </DialogFooter>
  );
}
