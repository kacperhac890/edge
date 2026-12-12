import type { Metadata } from "next";
import { AnalysisView } from "@/components/views/analysis-view";

export const metadata: Metadata = { title: "Analiza AI" };

export default function AnalysisPage() {
  return <AnalysisView />;
}
