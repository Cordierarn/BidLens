import { Badge } from "@/components/ui/badge";
import type { AnalysisStatus } from "@/lib/analysis/status";
import { fr } from "@/lib/i18n/fr";

const TONES: Record<AnalysisStatus, "neutral" | "info" | "success" | "warning" | "danger"> = {
  pending_upload: "warning",
  uploaded: "info",
  extracting: "info",
  extracted: "success",
  analyzing: "info",
  completed: "success",
  failed: "danger",
};

export function StatusBadge({ status }: { status: AnalysisStatus }) {
  return <Badge tone={TONES[status]}>{fr.analysisStatus[status]}</Badge>;
}
