import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  LoaderCircle,
  X,
} from "lucide-react";
import { explorer } from "./transactions";
export type Tone = "success" | "error" | "pending" | "uncertain";
export function Feedback({
  message,
  tone,
  hash,
  dismiss,
}: {
  message: string;
  tone: Tone;
  hash: string;
  dismiss: () => void;
}) {
  const url = explorer(hash);
  const Icon =
    tone === "pending"
      ? LoaderCircle
      : tone === "success"
        ? CheckCircle2
        : AlertTriangle;
  return (
    <div
      className={"notice feedback " + tone}
      role={tone === "error" || tone === "uncertain" ? "alert" : "status"}
      aria-atomic="true"
    >
      <Icon size={20} />
      <div>
        {message}
        {url && (
          <a href={url} target="_blank" rel="noreferrer">
            View transaction · {hash.slice(0, 6)}…{hash.slice(-6)}{" "}
            <ArrowUpRight size={14} />
          </a>
        )}
      </div>
      {tone !== "pending" && (
        <button aria-label="Dismiss" onClick={dismiss}>
          <X size={17} />
        </button>
      )}
    </div>
  );
}
