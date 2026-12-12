import type { Metadata } from "next";
import { HistoryView } from "@/components/views/history-view";

export const metadata: Metadata = { title: "Historia analiz · przebiegi" };

export default function HistoryRunsPage() {
  return <HistoryView view="runs" />;
}
