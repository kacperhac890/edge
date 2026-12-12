import type { Metadata } from "next";
import { PerformanceView } from "@/components/views/performance-view";

export const metadata: Metadata = { title: "Statystyki skuteczności" };

export default function PerformancePage() {
  return <PerformanceView tax sport="all" />;
}
