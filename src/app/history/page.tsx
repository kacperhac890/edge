import type { Metadata } from "next";
import { HistoryView } from "@/components/views/history-view";

export const metadata: Metadata = { title: "Historia analiz" };

export default function HistoryPage() {
  return <HistoryView view="coupons" />;
}
